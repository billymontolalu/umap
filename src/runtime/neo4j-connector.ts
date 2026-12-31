import { validateJoinParameter } from "./join-key-contract.ts";
import { prepareReadRowContract } from "./result-contract.ts";
import neo4j from "neo4j-driver";

import type {
  NormalizedField,
  NormalizedModel,
  NormalizedSchemaGraph,
} from "../schema/normalize.ts";
import type {
  ConnectorAggregatePlan,
  ConnectorAggregateResult,
  Connector,
  ConnectorCapabilities,
  ConnectorReadPlan,
  ConnectorRow,
  ConnectorWritePlan,
  ConnectorWriteResult,
  QueryExecutionContext,
} from "./connector.ts";
import {
  normalizeBigInt,
  normalizeBoolean,
  normalizeBytes,
  normalizeCanonicalDecimal as normalizeDecimal,
  normalizeDate,
  normalizeFloat,
  normalizeInt,
  normalizeString,
} from "./scalar-normalization.ts";

const NEO4J_CONNECTOR_CAPABILITIES: ConnectorCapabilities = {
  equalityFilters: true,
  inFilters: true,
  comparisonFilters: true,
  ordering: true,
  pagination: true,
  distinct: false,
  singleSourceAggregates: true,
  createOne: true,
  updateOne: true,
  deleteOne: true,
  rootSelectionAfterWrite: true,
  embeddedWrites: false,
  listReplacementWrites: true,
};

export interface Neo4jRecordLike {
  toObject(): Record<string, unknown>;
  keys?: string[] | undefined;
  get?(key: string): unknown;
}

export interface Neo4jQueryResultLike {
  records: Neo4jRecordLike[];
}

export interface Neo4jSessionLike {
  run(
    query: string,
    parameters?: Record<string, unknown>,
  ): Promise<Neo4jQueryResultLike>;
  close(): Promise<void> | void;
}

export interface Neo4jDriverLike {
  session(config?: Record<string, unknown>): Neo4jSessionLike;
}

export interface Neo4jConnectorOptions {
  schema: NormalizedSchemaGraph;
  datasourceName: string;
  driver?: Neo4jDriverLike | undefined;
  connectionString?: string | URL | undefined;
  username?: string | undefined;
  password?: string | undefined;
  database?: string | undefined;
  driverConfig?: Record<string, unknown> | undefined;
}

export interface RenderedNeo4jReadQuery {
  text: string;
  parameters: Record<string, unknown>;
}

export type Neo4jConnectorErrorCode =
  | "neo4j_connector_driver_not_configured"
  | "neo4j_connector_auth_not_configured"
  | "neo4j_connector_datasource_not_found"
  | "neo4j_connector_datasource_mismatch"
  | "neo4j_connector_model_not_found"
  | "neo4j_connector_path_read_only"
  | "neo4j_connector_source_kind_unsupported"
  | "neo4j_connector_field_not_found"
  | "neo4j_connector_pagination_invalid"
  | "neo4j_connector_relation_field_unsupported"
  | "neo4j_connector_operator_unsupported"
  | "neo4j_connector_write_result_missing";

export class Neo4jConnectorError extends Error {
  readonly code: Neo4jConnectorErrorCode;

  constructor(code: Neo4jConnectorErrorCode, message: string) {
    super(message);
    this.name = "Neo4jConnectorError";
    this.code = code;
  }
}

export class Neo4jConnector implements Connector {
  readonly providerKind = "neo4j" as const;
  readonly capabilities = NEO4J_CONNECTOR_CAPABILITIES;

  private readonly driver: Neo4jDriverLike;

  constructor(private readonly options: Neo4jConnectorOptions) {
    ensureNeo4jDatasource(options.schema, options.datasourceName);

    if (options.driver) {
      this.driver = options.driver;
      return;
    }

    if (!options.connectionString) {
      throw new Neo4jConnectorError(
        "neo4j_connector_driver_not_configured",
        `Neo4j connector for datasource "${options.datasourceName}" requires either a driver or a connection string.`,
      );
    }

    if (!options.username || !options.password) {
      throw new Neo4jConnectorError(
        "neo4j_connector_auth_not_configured",
        `Neo4j connector for datasource "${options.datasourceName}" requires both username and password when a driver override is not provided.`,
      );
    }

    this.driver = createDefaultNeo4jDriver(
      options.connectionString,
      options.username,
      options.password,
      options.driverConfig,
    );
  }

  async executeRead(
    plan: ConnectorReadPlan,
    _ctx: QueryExecutionContext,
  ): Promise<ConnectorRow[]> {
    const model = getNeo4jModelForPlan(
      this.options.schema,
      this.options.datasourceName,
      plan,
    );
    const rendered = buildNeo4jReadQuery(
      this.options.schema,
      this.options.datasourceName,
      plan,
    );
    const session = this.driver.session(buildNeo4jSessionConfig(this.options.database));

    try {
      const result = await session.run(rendered.text, rendered.parameters);
      const paths = model.source.path ? [...new Set([...(plan.contractProjection ?? plan.projection), model.source.path.bind, model.source.path.target])] : plan.contractProjection ?? plan.projection;
      const conformRow = prepareReadRowContract(this.options.schema, model.name, paths, {
        normalizeScalar: (field, value) => normalizeNeo4jScalarValue(field.type, value),
      });
      return result.records.map(record => conformRow(neo4jRecordToObject(record)));
    } finally {
      await session.close();
    }
  }

  async executeAggregate(
    plan: ConnectorAggregatePlan,
    _ctx: QueryExecutionContext,
  ): Promise<ConnectorAggregateResult> {
    const model = getNeo4jModelForPlan(
      this.options.schema,
      this.options.datasourceName,
      plan,
    );
    const rendered = buildNeo4jAggregateQuery(
      this.options.schema,
      this.options.datasourceName,
      plan,
    );
    const session = this.driver.session(buildNeo4jSessionConfig(this.options.database));

    try {
      const result = await session.run(rendered.text, rendered.parameters);
      return normalizeNeo4jAggregateResult(
        model,
        plan.selection,
        result.records[0] ? neo4jRecordToObject(result.records[0]) : {},
      );
    } finally {
      await session.close();
    }
  }

  async executeWrite(
    plan: ConnectorWritePlan,
    _ctx: QueryExecutionContext,
  ): Promise<ConnectorWriteResult> {
    const model = getNeo4jModelForPlan(
      this.options.schema,
      this.options.datasourceName,
      plan,
    );
    assertNodeOperation(model);
    const rendered = buildNeo4jWriteQuery(model, plan);
    const session = this.driver.session(buildNeo4jWriteSessionConfig(this.options.database));

    try {
      const result = await session.run(rendered.text, rendered.parameters);
      const row = result.records[0]
        ? normalizeNeo4jRow(model, plan.projection, neo4jRecordToObject(result.records[0]))
        : null;

      return {
        row,
        notFound: row === null && plan.action !== "create",
      };
    } finally {
      await session.close();
    }
  }
}

function assertNodeOperation(model: NormalizedModel) {
  if (model.source.kind === "path") throw new Neo4jConnectorError("neo4j_connector_path_read_only", "Path models support reads only; writes and aggregates are unsupported.");
}
function renderReadMatch(model: NormalizedModel): string {
  const path = model.source.path;
  if (model.source.kind !== "path") return `MATCH (node:${quoteCypherIdentifier(model.source.name)})`;
  if (!path || path.via.length < 1 || path.via.length > 4) throw new Neo4jConnectorError("neo4j_connector_source_kind_unsupported", "Invalid normalized path metadata");
  return `MATCH (origin:${quoteCypherIdentifier(path.start)})` + path.via.map((type, i) =>
    `-[:${quoteCypherIdentifier(type)}]->${i === path.via.length - 1 ? `(node:${quoteCypherIdentifier(model.source.name)})` : "()"}`).join("");
}
function readProperty(model: NormalizedModel, field: NormalizedField): string {
  const path = model.source.path;
  if (path && field.name === path.identity) {
    const start = `toString(origin.${quoteCypherIdentifier(getPhysicalFieldName(model.fields[path.bind]!))})`;
    const end = `toString(node.${quoteCypherIdentifier(getPhysicalFieldName(model.fields[path.target]!))})`;
    // Length prefix makes the business-key pair encoding unambiguous; no Neo4j internal IDs.
    return `(toString(size(${start})) + ':' + ${start} + ${end})`;
  }
  return `${path && field.name === path.bind ? "origin" : "node"}.${quoteCypherIdentifier(getPhysicalFieldName(field))}`;
}

export function buildNeo4jReadQuery(
  schema: NormalizedSchemaGraph,
  datasourceName: string,
  plan: ConnectorReadPlan,
): RenderedNeo4jReadQuery {
  const model = getNeo4jModelForPlan(schema, datasourceName, plan);
  const builder = new CypherParameterBuilder();
  const conditions: string[] = [];

  if (plan.kind === "relation") {
    conditions.push(
      renderCypherInCondition(model, plan.join.field, plan.join.values, builder),
    );
  }

  if (plan.where) {
    conditions.push(...renderCypherWhereConditions(model, plan.where, builder));
  }

  const segments = [renderReadMatch(model)];
  if (conditions.length > 0) segments.push(`WHERE ${conditions.join(" AND ")}`);
  if (model.source.kind === "path") segments.push("WITH DISTINCT origin, node");
  const projection = model.source.path ? [...new Set([...plan.projection, model.source.path.bind, model.source.path.target])] : plan.projection;
  segments.push(`RETURN ${renderCypherProjection(model, projection)}`);

  const orderBy = renderCypherOrderBy(model, plan.orderBy);
  if (orderBy) {
    segments.push(`ORDER BY ${orderBy}`);
  }

  const skipParam = renderCypherSkip(plan, builder);
  if (skipParam) {
    segments.push(skipParam);
  }

  const limitParam = renderCypherLimit(plan, builder);
  if (limitParam) {
    segments.push(limitParam);
  }

  return {
    text: segments.join(" "),
    parameters: builder.parameters,
  };
}

export function buildNeo4jAggregateQuery(
  schema: NormalizedSchemaGraph,
  datasourceName: string,
  plan: ConnectorAggregatePlan,
): RenderedNeo4jReadQuery {
  const model = getNeo4jModelForPlan(schema, datasourceName, plan);
  assertNodeOperation(model);
  const builder = new CypherParameterBuilder();
  const conditions = plan.where
    ? renderCypherWhereConditions(model, plan.where, builder)
    : [];
  const segments = [
    `MATCH (node:${quoteCypherIdentifier(model.source.name)})`,
  ];

  if (conditions.length > 0) {
    segments.push(`WHERE ${conditions.join(" AND ")}`);
  }

  segments.push(`RETURN ${renderCypherAggregateProjection(model, plan.selection)}`);

  return {
    text: segments.join(" "),
    parameters: builder.parameters,
  };
}

function buildNeo4jWriteQuery(
  model: NormalizedModel,
  plan: ConnectorWritePlan,
): RenderedNeo4jReadQuery {
  const builder = new CypherParameterBuilder();
  const projection = renderCypherProjection(model, plan.projection);

  if (plan.action === "create") {
    const segments = [`CREATE (node:${quoteCypherIdentifier(model.source.name)})`];

    if (plan.data && Object.keys(plan.data).length > 0) {
      segments.push(`SET node += ${builder.param(buildNeo4jWriteData(model, plan.data))}`);
    }

    if (plan.projection.length > 0) {
      segments.push(`RETURN ${projection}`);
    } else {
      segments.push(`RETURN 1 AS ${quoteCypherIdentifier("__written")}`);
    }

    return {
      text: segments.join(" "),
      parameters: builder.parameters,
    };
  }

  const whereConditions = plan.where
    ? renderCypherWhereConditions(model, plan.where, builder)
    : [];
  const segments = [`MATCH (node:${quoteCypherIdentifier(model.source.name)})`];

  if (whereConditions.length > 0) {
    segments.push(`WHERE ${whereConditions.join(" AND ")}`);
  }

  segments.push("WITH node LIMIT 1");

  if (plan.action === "update") {
    if (plan.data && Object.keys(plan.data).length > 0) {
      segments.push(`SET node += ${builder.param(buildNeo4jWriteData(model, plan.data))}`);
    }

    if (plan.projection.length > 0) {
      segments.push(`RETURN ${projection}`);
    } else {
      segments.push(`RETURN 1 AS ${quoteCypherIdentifier("__written")}`);
    }

    return {
      text: segments.join(" "),
      parameters: builder.parameters,
    };
  }

  if (plan.projection.length > 0) {
    const payloadEntries = plan.projection.map((fieldName) => {
      const field = getScalarField(model, fieldName);
      return `${quoteCypherIdentifier(field.name)}: node.${quoteCypherIdentifier(getPhysicalFieldName(field))}`;
    });
    segments.push(`WITH node, {${payloadEntries.join(", ")}} AS payload`);
    segments.push("DETACH DELETE node");
    segments.push(
      `RETURN ${plan.projection.map((fieldName) => `payload.${quoteCypherIdentifier(fieldName)} AS ${quoteCypherIdentifier(fieldName)}`).join(", ")}`,
    );
  } else {
    segments.push("DETACH DELETE node");
    segments.push(`RETURN 1 AS ${quoteCypherIdentifier("__written")}`);
  }

  return {
    text: segments.join(" "),
    parameters: builder.parameters,
  };
}

function createDefaultNeo4jDriver(
  connectionString: string | URL,
  username: string,
  password: string,
  driverConfig?: Record<string, unknown> | undefined,
): Neo4jDriverLike {
  if (driverConfig) {
    return neo4j.driver(
      String(connectionString),
      neo4j.auth.basic(username, password),
      driverConfig as never,
    );
  }

  return neo4j.driver(
    String(connectionString),
    neo4j.auth.basic(username, password),
  );
}

function buildNeo4jSessionConfig(
  database: string | undefined,
): Record<string, unknown> {
  const config: Record<string, unknown> = {
    defaultAccessMode: neo4j.session.READ,
  };

  if (database) {
    config.database = database;
  }

  return config;
}

function buildNeo4jWriteSessionConfig(
  database: string | undefined,
): Record<string, unknown> {
  const config: Record<string, unknown> = {
    defaultAccessMode: neo4j.session.WRITE,
  };

  if (database) {
    config.database = database;
  }

  return config;
}

function ensureNeo4jDatasource(
  schema: NormalizedSchemaGraph,
  datasourceName: string,
) {
  const datasource = schema.datasources[datasourceName];

  if (!datasource) {
    throw new Neo4jConnectorError(
      "neo4j_connector_datasource_not_found",
      `Datasource "${datasourceName}" was not found in the schema graph.`,
    );
  }

  if (datasource.providerKind !== "neo4j") {
    throw new Neo4jConnectorError(
      "neo4j_connector_datasource_mismatch",
      `Datasource "${datasourceName}" is not a Neo4j datasource.`,
    );
  }

  return datasource;
}

function getNeo4jModelForPlan(
  schema: NormalizedSchemaGraph,
  datasourceName: string,
  plan: ConnectorReadPlan | ConnectorWritePlan | ConnectorAggregatePlan,
): NormalizedModel {
  const datasource = ensureNeo4jDatasource(schema, datasourceName);

  if (plan.source.datasourceName !== datasourceName) {
    throw new Neo4jConnectorError(
      "neo4j_connector_datasource_mismatch",
      `Plan datasource "${plan.source.datasourceName}" does not match connector "${datasourceName}".`,
    );
  }

  if (plan.source.provider !== datasource.provider) {
    throw new Neo4jConnectorError(
      "neo4j_connector_datasource_mismatch",
      `Plan provider "${plan.source.provider}" does not match datasource "${datasourceName}".`,
    );
  }

  const model = schema.models[plan.modelName];
  if (!model) {
    throw new Neo4jConnectorError(
      "neo4j_connector_model_not_found",
      `Model "${plan.modelName}" was not found in the schema graph.`,
    );
  }

  if (model.source.kind !== "node" && model.source.kind !== "path") {
    throw new Neo4jConnectorError(
      "neo4j_connector_source_kind_unsupported",
      `Neo4j connector only supports source kinds "node" and "path", but model "${model.name}" uses "${model.source.kind}".`,
    );
  }

  return model;
}

function buildNeo4jWriteData(
  model: NormalizedModel,
  data: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(data).map(([fieldName, value]) => {
      const field = getScalarField(model, fieldName);
      return [getPhysicalFieldName(field), value] as const;
    }),
  );
}

function renderCypherProjection(model: NormalizedModel, fields: string[]): string {
  return fields
    .map((fieldName) => {
      const field = getScalarField(model, fieldName);
      return `${readProperty(model, field)} AS ${quoteCypherIdentifier(field.name)}`;
    })
    .join(", ");
}

function renderCypherAggregateProjection(
  model: NormalizedModel,
  selection: ConnectorAggregatePlan["selection"],
): string {
  const expressions: string[] = [];

  if (selection._count?._all) {
    expressions.push(
      `count(*) AS ${quoteCypherIdentifier(getAggregateAlias("_count", "_all"))}`,
    );
  }

  for (const fieldName of selection._count?.fields ?? []) {
    const field = getScalarField(model, fieldName);
    expressions.push(
      `count(node.${quoteCypherIdentifier(getPhysicalFieldName(field))}) AS ${quoteCypherIdentifier(getAggregateAlias("_count", fieldName))}`,
    );
  }

  for (const fieldName of selection._min ?? []) {
    expressions.push(renderNamedCypherAggregate(model, "_min", fieldName));
  }

  for (const fieldName of selection._max ?? []) {
    expressions.push(renderNamedCypherAggregate(model, "_max", fieldName));
  }

  for (const fieldName of selection._sum ?? []) {
    expressions.push(renderNamedCypherAggregate(model, "_sum", fieldName));
  }

  for (const fieldName of selection._avg ?? []) {
    expressions.push(renderNamedCypherAggregate(model, "_avg", fieldName));
  }

  return expressions.join(", ");
}

function renderNamedCypherAggregate(
  model: NormalizedModel,
  operation: "_min" | "_max" | "_sum" | "_avg",
  fieldName: string,
): string {
  const field = getScalarField(model, fieldName);
  const functionName =
    operation === "_min"
      ? "min"
      : operation === "_max"
        ? "max"
        : operation === "_sum"
          ? "sum"
          : "avg";

  return `${functionName}(node.${quoteCypherIdentifier(getPhysicalFieldName(field))}) AS ${quoteCypherIdentifier(getAggregateAlias(operation, fieldName))}`;
}

function renderCypherWhereConditions(
  model: NormalizedModel,
  where: Record<string, unknown>,
  builder: CypherParameterBuilder,
): string[] {
  const conditions: string[] = [];

  for (const [fieldName, expected] of Object.entries(where)) {
    const field = getScalarField(model, fieldName);
    const propertyReference = readProperty(model, field);

    if (!isPlainObject(expected)) {
      if (expected === null) {
        conditions.push(`${propertyReference} IS NULL`);
      } else {
        conditions.push(`${propertyReference} = ${builder.param(expected)}`);
      }
      continue;
    }

    const supportedKeys = new Set(["eq", "in", "gt", "gte", "lt", "lte"]);

    for (const operator of Object.keys(expected)) {
      if (!supportedKeys.has(operator)) {
        throw new Neo4jConnectorError(
          "neo4j_connector_operator_unsupported",
          `Where operator "${operator}" on field "${model.name}.${fieldName}" is not supported by the Neo4j connector.`,
        );
      }
    }

    const fieldConditions: string[] = [];

    if ("eq" in expected) {
      if (expected.eq === null) {
        fieldConditions.push(`${propertyReference} IS NULL`);
      } else {
        fieldConditions.push(`${propertyReference} = ${builder.param(expected.eq)}`);
      }
    }

    if ("in" in expected) {
      const values = Array.isArray(expected.in) ? expected.in : [];
      fieldConditions.push(`${propertyReference} IN ${builder.param(values)}`);
    }

    if ("gt" in expected) {
      fieldConditions.push(`${propertyReference} > ${builder.param(expected.gt)}`);
    }

    if ("gte" in expected) {
      fieldConditions.push(`${propertyReference} >= ${builder.param(expected.gte)}`);
    }

    if ("lt" in expected) {
      fieldConditions.push(`${propertyReference} < ${builder.param(expected.lt)}`);
    }

    if ("lte" in expected) {
      fieldConditions.push(`${propertyReference} <= ${builder.param(expected.lte)}`);
    }

    if (fieldConditions.length === 0) {
      throw new Neo4jConnectorError(
        "neo4j_connector_operator_unsupported",
        `Where object on field "${model.name}.${fieldName}" does not contain a supported operator.`,
      );
    }

    conditions.push(
      fieldConditions.length === 1 ? fieldConditions[0] : `(${fieldConditions.join(" AND ")})`,
    );
  }

  return conditions;
}

function renderCypherInCondition(
  model: NormalizedModel,
  fieldName: string,
  values: unknown[],
  builder: CypherParameterBuilder,
): string {
  const field = getScalarField(model, fieldName);
  const keys = values.map(value => {
    const key = validateJoinParameter(field, value, "neo4j");
    return typeof key === "bigint" ? neo4j.int(key.toString()) : key;
  });
  return `${readProperty(model, field)} IN ${builder.param(keys)}`;
}

function renderCypherOrderBy(
  model: NormalizedModel,
  orderBy: unknown,
): string | null {
  const instructions = normalizeOrderByInstructions(orderBy);
  if (instructions.length === 0) {
    return null;
  }

  return instructions
    .map((instruction) => {
      const field = getScalarField(model, instruction.field);
      return `${readProperty(model, field)} ${instruction.direction.toUpperCase()}`;
    })
    .join(", ");
}

function encodePaginationInteger(value: number): ReturnType<typeof neo4j.int> {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Neo4jConnectorError("neo4j_connector_pagination_invalid", "Neo4j pagination requires a non-negative safe integer.");
  }
  return neo4j.int(value);
}

function renderCypherSkip(
  plan: ConnectorReadPlan,
  builder: CypherParameterBuilder,
): string | null {
  if (plan.skip === undefined) {
    return null;
  }

  return `SKIP ${builder.param(encodePaginationInteger(plan.skip))}`;
}

function renderCypherLimit(
  plan: ConnectorReadPlan,
  builder: CypherParameterBuilder,
): string | null {
  let limit = plan.take;

  if (plan.kind === "root" && plan.action === "findUnique" && limit === undefined) {
    limit = 2;
  }

  if (limit === undefined) {
    return null;
  }

  return `LIMIT ${builder.param(encodePaginationInteger(limit))}`;
}

function getScalarField(model: NormalizedModel, fieldName: string): NormalizedField {
  const field = model.fields[fieldName];

  if (!field) {
    throw new Neo4jConnectorError(
      "neo4j_connector_field_not_found",
      `Field "${model.name}.${fieldName}" was not found on model "${model.name}".`,
    );
  }

  if (field.kind === "relation") {
    throw new Neo4jConnectorError(
      "neo4j_connector_relation_field_unsupported",
      `Relation field "${model.name}.${fieldName}" cannot be translated into a single-node Neo4j query.`,
    );
  }

  return field;
}

function getPhysicalFieldName(field: NormalizedField): string {
  return field.mappedName ?? field.name;
}

function quoteCypherIdentifier(value: string): string {
  return `\`${value.replaceAll("`", "``")}\``;
}

function normalizeNeo4jRow(
  model: NormalizedModel,
  projection: string[],
  row: Record<string, unknown>,
): ConnectorRow {
  const normalized: ConnectorRow = {};

  for (const fieldName of projection) {
    const field = getScalarField(model, fieldName);
    normalized[fieldName] = normalizeNeo4jFieldValue(field, row[fieldName]);
  }

  return normalized;
}

function normalizeNeo4jAggregateResult(
  model: NormalizedModel,
  selection: ConnectorAggregatePlan["selection"],
  row: Record<string, unknown>,
): ConnectorAggregateResult {
  const result: ConnectorAggregateResult = {};

  if (selection._count) {
    const counts: Record<string, number> = {};

    if (selection._count._all) {
      counts._all = normalizeAggregateCountValue(row[getAggregateAlias("_count", "_all")]);
    }

    for (const fieldName of selection._count.fields) {
      counts[fieldName] = normalizeAggregateCountValue(
        row[getAggregateAlias("_count", fieldName)],
      );
    }

    result._count = counts;
  }

  if (selection._min) {
    result._min = Object.fromEntries(
      selection._min.map((fieldName) => [
        fieldName,
        normalizeNeo4jNamedAggregateValue(
          model,
          fieldName,
          "_min",
          row[getAggregateAlias("_min", fieldName)],
        ),
      ]),
    );
  }

  if (selection._max) {
    result._max = Object.fromEntries(
      selection._max.map((fieldName) => [
        fieldName,
        normalizeNeo4jNamedAggregateValue(
          model,
          fieldName,
          "_max",
          row[getAggregateAlias("_max", fieldName)],
        ),
      ]),
    );
  }

  if (selection._sum) {
    result._sum = Object.fromEntries(
      selection._sum.map((fieldName) => [
        fieldName,
        normalizeNeo4jNamedAggregateValue(
          model,
          fieldName,
          "_sum",
          row[getAggregateAlias("_sum", fieldName)],
        ),
      ]),
    );
  }

  if (selection._avg) {
    result._avg = Object.fromEntries(
      selection._avg.map((fieldName) => [
        fieldName,
        normalizeNeo4jNamedAggregateValue(
          model,
          fieldName,
          "_avg",
          row[getAggregateAlias("_avg", fieldName)],
        ),
      ]),
    );
  }

  return result;
}

function normalizeAggregateCountValue(value: unknown): number {
  if (value === null || value === undefined) {
    return 0;
  }

  return normalizeInt(value);
}

function normalizeNeo4jNamedAggregateValue(
  model: NormalizedModel,
  fieldName: string,
  operation: "_min" | "_max" | "_sum" | "_avg",
  value: unknown,
): unknown {
  if (value === null || value === undefined) {
    return null;
  }

  if (operation === "_avg") {
    return normalizeFloat(value);
  }

  return normalizeNeo4jFieldValue(getScalarField(model, fieldName), value);
}

function getAggregateAlias(
  operation: "_count" | "_min" | "_max" | "_sum" | "_avg",
  fieldName: string,
): string {
  return `__umap${operation}_${fieldName}`;
}

function neo4jRecordToObject(record: Neo4jRecordLike): Record<string, unknown> {
  if (typeof record.toObject === "function") {
    return record.toObject();
  }

  const object: Record<string, unknown> = {};

  for (const key of record.keys ?? []) {
    object[key] = record.get?.(key);
  }

  return object;
}

function normalizeNeo4jFieldValue(field: NormalizedField, value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (field.arity === "list" && Array.isArray(value)) {
    return value.map((item) => normalizeNeo4jScalarValue(field.type, item));
  }

  return normalizeNeo4jScalarValue(field.type, value);
}

function normalizeNeo4jScalarValue(type: string, value: unknown): unknown {
  switch (type) {
    case "String":
      return normalizeString(value);
    case "Boolean":
      return normalizeBoolean(value);
    case "Int":
      return normalizeInt(value);
    case "Float":
      return normalizeFloat(value);
    case "BigInt":
      return normalizeBigInt(value);
    case "Decimal":
      return normalizeDecimal(value);
    case "DateTime":
      return normalizeDate(value);
    case "Bytes":
      return normalizeBytes(value);
    default:
      return value;
  }
}

function normalizeOrderByInstructions(
  orderBy: unknown,
): Array<{ field: string; direction: "asc" | "desc" }> {
  if (Array.isArray(orderBy)) {
    return orderBy.flatMap((entry) => normalizeOrderByInstructions(entry));
  }

  if (!isPlainObject(orderBy)) {
    return [];
  }

  return Object.entries(orderBy)
    .filter(
      (entry): entry is [string, "asc" | "desc"] =>
        entry[1] === "asc" || entry[1] === "desc",
    )
    .map(([field, direction]) => ({
      field,
      direction,
    }));
}

function isPlainObject(
  value: unknown,
): value is Record<string, unknown> & {
  eq?: unknown;
  in?: unknown;
  gt?: unknown;
  gte?: unknown;
  lt?: unknown;
  lte?: unknown;
} {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

class CypherParameterBuilder {
  readonly parameters: Record<string, unknown> = {};

  private counter = 0;

  param(value: unknown): string {
    this.counter += 1;
    const key = `p${this.counter}`;
    this.parameters[key] = value;
    return `$${key}`;
  }
}
