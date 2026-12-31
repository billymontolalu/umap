import { SQL } from "bun";

import type { NormalizedField, NormalizedModel, NormalizedSchemaGraph } from "../schema/normalize.ts";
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
import { normalizeCanonicalDecimal } from "./scalar-normalization.ts";

const SQL_CONNECTOR_CAPABILITIES: ConnectorCapabilities = {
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
  listReplacementWrites: false,
};

const MYSQL_PROVIDERS = new Set(["mysql"]);
const DOUBLE_QUOTE_PROVIDERS = new Set([
  "postgresql",
  "postgres",
  "cockroachdb",
  "sqlite",
]);

export interface SQLUnsafeClient {
  unsafe<T = unknown>(query: string, values?: unknown[]): Promise<T>;
}

export interface SQLConnectorOptions {
  schema: NormalizedSchemaGraph;
  datasourceName: string;
  client?: SQLUnsafeClient | undefined;
  connectionString?: string | URL | undefined;
  clientOptions?: Record<string, unknown> | undefined;
}

export interface RenderedSQLQuery {
  text: string;
  values: unknown[];
}

export type SQLConnectorErrorCode =
  | "sql_connector_client_not_configured"
  | "sql_connector_datasource_not_found"
  | "sql_connector_datasource_mismatch"
  | "sql_connector_provider_unsupported"
  | "sql_connector_model_not_found"
  | "sql_connector_source_kind_unsupported"
  | "sql_connector_field_not_found"
  | "sql_connector_relation_field_unsupported"
  | "sql_connector_operator_unsupported"
  | "sql_connector_write_readback_unsupported"
  | "sql_connector_write_result_missing";

export class SQLConnectorError extends Error {
  readonly code: SQLConnectorErrorCode;

  constructor(code: SQLConnectorErrorCode, message: string) {
    super(message);
    this.name = "SQLConnectorError";
    this.code = code;
  }
}

export class SQLConnector implements Connector {
  readonly providerKind = "sql" as const;
  readonly capabilities = SQL_CONNECTOR_CAPABILITIES;

  private readonly client: SQLUnsafeClient;

  constructor(private readonly options: SQLConnectorOptions) {
    ensureSQLDatasource(options.schema, options.datasourceName);

    if (options.client) {
      this.client = options.client;
      return;
    }

    if (!options.connectionString) {
      throw new SQLConnectorError(
        "sql_connector_client_not_configured",
        `SQL connector for datasource "${options.datasourceName}" requires either a client or a connection string.`,
      );
    }

    this.client = createDefaultSQLClient(
      options.connectionString,
      options.clientOptions,
    );
  }

  async executeRead(
    plan: ConnectorReadPlan,
    _ctx: QueryExecutionContext,
  ): Promise<ConnectorRow[]> {
    const model = getSQLModelForPlan(
      this.options.schema,
      this.options.datasourceName,
      plan,
    );
    const rendered = buildSQLReadQuery(
      this.options.schema,
      this.options.datasourceName,
      plan,
    );
    const rows = await this.client.unsafe<ConnectorRow[]>(rendered.text, rendered.values);

    return rows.map((row) => normalizeSQLRow(model, plan.projection, row));
  }

  async executeAggregate(
    plan: ConnectorAggregatePlan,
    _ctx: QueryExecutionContext,
  ): Promise<ConnectorAggregateResult> {
    const model = getSQLModelForPlan(
      this.options.schema,
      this.options.datasourceName,
      plan,
    );
    const rendered = buildSQLAggregateQuery(
      this.options.schema,
      this.options.datasourceName,
      plan,
    );
    const rows = await this.client.unsafe<ConnectorRow[]>(rendered.text, rendered.values);

    return normalizeSQLAggregateResult(model, plan.selection, rows[0] ?? {});
  }

  async executeWrite(
    plan: ConnectorWritePlan,
    ctx: QueryExecutionContext,
  ): Promise<ConnectorWriteResult> {
    const model = getSQLModelForPlan(
      this.options.schema,
      this.options.datasourceName,
      plan,
    );
    const provider = normalizeSQLProvider(model.source.provider);

    if (plan.action === "create") {
      return this.executeCreate(model, provider, plan, ctx);
    }

    if (plan.action === "update") {
      return this.executeUpdate(model, provider, plan, ctx);
    }

    return this.executeDelete(model, provider, plan, ctx);
  }

  private async executeCreate(
    model: NormalizedModel,
    provider: "mysql" | "quoted",
    plan: ConnectorWritePlan,
    ctx: QueryExecutionContext,
  ): Promise<ConnectorWriteResult> {
    const rendered = buildSQLCreateQuery(model, provider, plan);

    if (provider === "quoted" && plan.projection.length > 0) {
      const rows = await this.client.unsafe<ConnectorRow[]>(rendered.text, rendered.values);
      const row = rows[0];

      if (!row) {
        throw new SQLConnectorError(
          "sql_connector_write_result_missing",
          `SQL create on model "${model.name}" did not return a row for the requested projection.`,
        );
      }

      return {
        row: normalizeSQLRow(model, plan.projection, row),
        notFound: false,
      };
    }

    await this.client.unsafe(rendered.text, rendered.values);

    if (plan.projection.length === 0) {
      return {
        row: {},
        notFound: false,
      };
    }

    if (!plan.readbackWhere) {
      throw new SQLConnectorError(
        "sql_connector_write_readback_unsupported",
        `SQL create on model "${model.name}" membutuhkan unique readback lookup untuk mengembalikan payload, tetapi data final tidak memuat field unique yang dapat dipakai.`,
      );
    }

    return {
      row: await this.readBackUniqueRow(model, plan.projection, plan.readbackWhere, ctx),
      notFound: false,
    };
  }

  private async executeUpdate(
    model: NormalizedModel,
    provider: "mysql" | "quoted",
    plan: ConnectorWritePlan,
    ctx: QueryExecutionContext,
  ): Promise<ConnectorWriteResult> {
    if (!plan.where) {
      throw new SQLConnectorError(
        "sql_connector_write_result_missing",
        `SQL update on model "${model.name}" requires a unique where lookup.`,
      );
    }

    if (!plan.data || Object.keys(plan.data).length === 0) {
      const existingRow = await this.readExistingMutationRow(model, plan, ctx);

      if (existingRow === null) {
        return {
          row: null,
          notFound: true,
        };
      }

      return {
        row: existingRow,
        notFound: false,
      };
    }

    if (provider === "quoted" && plan.projection.length > 0) {
      const rendered = buildSQLUpdateQuery(model, provider, plan, true);
      const rows = await this.client.unsafe<ConnectorRow[]>(rendered.text, rendered.values);
      const row = rows[0];

      if (!row) {
        return {
          row: null,
          notFound: true,
        };
      }

      return {
        row: normalizeSQLRow(model, plan.projection, row),
        notFound: false,
      };
    }

    const existingRow = await this.readExistingMutationRow(model, plan, ctx);
    if (existingRow === null) {
      return {
        row: null,
        notFound: true,
      };
    }

    const rendered = buildSQLUpdateQuery(model, provider, plan, false);
    await this.client.unsafe(rendered.text, rendered.values);

    if (plan.projection.length === 0) {
      return {
        row: {},
        notFound: false,
      };
    }

    const readbackWhere = plan.readbackWhere ?? plan.where;
    return {
      row: await this.readBackUniqueRow(model, plan.projection, readbackWhere, ctx),
      notFound: false,
    };
  }

  private async executeDelete(
    model: NormalizedModel,
    provider: "mysql" | "quoted",
    plan: ConnectorWritePlan,
    ctx: QueryExecutionContext,
  ): Promise<ConnectorWriteResult> {
    if (!plan.where) {
      throw new SQLConnectorError(
        "sql_connector_write_result_missing",
        `SQL delete on model "${model.name}" requires a unique where lookup.`,
      );
    }

    const existingRow = await this.readExistingMutationRow(model, plan, ctx);
    if (existingRow === null) {
      return {
        row: null,
        notFound: true,
      };
    }

    const rendered = buildSQLDeleteQuery(model, provider, plan);
    await this.client.unsafe(rendered.text, rendered.values);

    if (plan.projection.length === 0) {
      return {
        row: {},
        notFound: false,
      };
    }

    return {
      row: existingRow,
      notFound: false,
    };
  }

  private async readExistingMutationRow(
    model: NormalizedModel,
    plan: ConnectorWritePlan,
    ctx: QueryExecutionContext,
  ): Promise<ConnectorRow | null> {
    if (!plan.where) {
      return null;
    }

    const projection =
      plan.projection.length > 0 ? plan.projection : Object.keys(plan.where);

    const rows = await this.executeRead(
      {
        kind: "root",
        stepId: `${plan.stepId}:read_existing`,
        modelName: model.name,
        source: plan.source,
        action: "findUnique",
        projection,
        where: plan.where,
      },
      {
        stepId: `${ctx.stepId}:read_existing`,
        path: [...ctx.path, "$readExisting"],
      },
    );

    return rows[0] ?? null;
  }

  private async readBackUniqueRow(
    model: NormalizedModel,
    projection: string[],
    where: Record<string, unknown>,
    ctx: QueryExecutionContext,
  ): Promise<ConnectorRow> {
    const rows = await this.executeRead(
      {
        kind: "root",
        stepId: `${ctx.stepId}:read_back`,
        modelName: model.name,
        source: model.source,
        action: "findUnique",
        projection,
        where,
      },
      {
        stepId: `${ctx.stepId}:read_back`,
        path: [...ctx.path, "$readBack"],
      },
    );
    const row = rows[0];

    if (!row) {
      throw new SQLConnectorError(
        "sql_connector_write_result_missing",
        `SQL mutation on model "${model.name}" did not return a row for the requested readback payload.`,
      );
    }

    return row;
  }
}

export function buildSQLReadQuery(
  schema: NormalizedSchemaGraph,
  datasourceName: string,
  plan: ConnectorReadPlan,
): RenderedSQLQuery {
  const datasource = ensureSQLDatasource(schema, datasourceName);
  const model = getSQLModelForPlan(schema, datasourceName, plan);

  const provider = normalizeSQLProvider(model.source.provider);
  const builder = new SQLStringBuilder(provider);

  const projection = renderProjection(model, plan.projection, provider);
  const fromClause = renderTableReference(model, provider);
  const conditions: string[] = [];

  if (plan.kind === "relation") {
    conditions.push(
      renderInCondition(
        model,
        plan.join.field,
        plan.join.values,
        provider,
        builder,
      ),
    );
  }

  if (plan.where) {
    conditions.push(...renderWhereConditions(model, plan.where, provider, builder));
  }

  const orderBy = renderOrderBy(model, plan.orderBy, provider);
  const limit = renderLimit(plan, builder);
  const offset = renderOffset(plan, builder);

  const segments = [`SELECT ${projection} FROM ${fromClause}`];

  if (conditions.length > 0) {
    segments.push(`WHERE ${conditions.join(" AND ")}`);
  }

  if (orderBy) {
    segments.push(`ORDER BY ${orderBy}`);
  }

  if (limit) {
    segments.push(limit);
  }

  if (offset) {
    segments.push(offset);
  }

  return {
    text: segments.join(" "),
    values: builder.values,
  };
}

export function buildSQLAggregateQuery(
  schema: NormalizedSchemaGraph,
  datasourceName: string,
  plan: ConnectorAggregatePlan,
): RenderedSQLQuery {
  ensureSQLDatasource(schema, datasourceName);
  const model = getSQLModelForPlan(schema, datasourceName, plan);
  const provider = normalizeSQLProvider(model.source.provider);
  const builder = new SQLStringBuilder(provider);
  const projection = renderAggregateProjection(model, plan.selection, provider);
  const fromClause = renderTableReference(model, provider);
  const conditions = plan.where
    ? renderWhereConditions(model, plan.where, provider, builder)
    : [];
  const segments = [`SELECT ${projection} FROM ${fromClause}`];

  if (conditions.length > 0) {
    segments.push(`WHERE ${conditions.join(" AND ")}`);
  }

  return {
    text: segments.join(" "),
    values: builder.values,
  };
}

function buildSQLCreateQuery(
  model: NormalizedModel,
  provider: "mysql" | "quoted",
  plan: ConnectorWritePlan,
): RenderedSQLQuery {
  const builder = new SQLStringBuilder(provider);
  const tableReference = renderTableReference(model, provider);
  const entries = Object.entries(plan.data ?? {});

  if (entries.length === 0) {
    const returning = renderReturningClause(model, plan.projection, provider);
    return {
      text:
        provider === "mysql"
          ? `INSERT INTO ${tableReference} () VALUES ()${returning}`
          : `INSERT INTO ${tableReference} DEFAULT VALUES${returning}`,
      values: builder.values,
    };
  }

  const columns = entries.map(([fieldName]) => {
    const field = getScalarField(model, fieldName);
    return quoteIdentifier(getPhysicalFieldName(field), provider);
  });
  const values = entries.map(([, value]) => builder.param(value));
  const returning = renderReturningClause(model, plan.projection, provider);

  return {
    text:
      `INSERT INTO ${tableReference} (${columns.join(", ")}) VALUES (${values.join(", ")})${returning}`,
    values: builder.values,
  };
}

function buildSQLUpdateQuery(
  model: NormalizedModel,
  provider: "mysql" | "quoted",
  plan: ConnectorWritePlan,
  includeReturning: boolean,
): RenderedSQLQuery {
  const builder = new SQLStringBuilder(provider);
  const tableReference = renderTableReference(model, provider);
  const assignments = Object.entries(plan.data ?? {}).map(([fieldName, value]) => {
    const field = getScalarField(model, fieldName);
    return `${quoteIdentifier(getPhysicalFieldName(field), provider)} = ${builder.param(value)}`;
  });
  const conditions = plan.where
    ? renderWhereConditions(model, plan.where, provider, builder)
    : [];
  const returning = includeReturning
    ? renderReturningClause(model, plan.projection, provider)
    : "";

  return {
    text:
      `UPDATE ${tableReference} SET ${assignments.join(", ")} WHERE ${conditions.join(" AND ")}${returning}`,
    values: builder.values,
  };
}

function buildSQLDeleteQuery(
  model: NormalizedModel,
  provider: "mysql" | "quoted",
  plan: ConnectorWritePlan,
): RenderedSQLQuery {
  const builder = new SQLStringBuilder(provider);
  const tableReference = renderTableReference(model, provider);
  const conditions = plan.where
    ? renderWhereConditions(model, plan.where, provider, builder)
    : [];

  return {
    text: `DELETE FROM ${tableReference} WHERE ${conditions.join(" AND ")}`,
    values: builder.values,
  };
}

function createDefaultSQLClient(
  connectionString: string | URL,
  clientOptions?: Record<string, unknown> | undefined,
): SQLUnsafeClient {
  if (clientOptions) {
    return new SQL(connectionString, clientOptions as never);
  }

  return new SQL(connectionString);
}

function ensureSQLDatasource(
  schema: NormalizedSchemaGraph,
  datasourceName: string,
) {
  const datasource = schema.datasources[datasourceName];

  if (!datasource) {
    throw new SQLConnectorError(
      "sql_connector_datasource_not_found",
      `Datasource "${datasourceName}" was not found in the schema graph.`,
    );
  }

  if (datasource.providerKind !== "sql") {
    throw new SQLConnectorError(
      "sql_connector_datasource_mismatch",
      `Datasource "${datasourceName}" is not a SQL datasource.`,
    );
  }

  normalizeSQLProvider(datasource.provider);
  return datasource;
}

function normalizeSQLProvider(provider: string): "mysql" | "quoted" {
  if (MYSQL_PROVIDERS.has(provider)) {
    return "mysql";
  }

  if (DOUBLE_QUOTE_PROVIDERS.has(provider)) {
    return "quoted";
  }

  throw new SQLConnectorError(
    "sql_connector_provider_unsupported",
    `SQL provider "${provider}" is not supported by the Bun SQL connector in V1.`,
  );
}

function getSQLModelForPlan(
  schema: NormalizedSchemaGraph,
  datasourceName: string,
  plan: ConnectorReadPlan | ConnectorWritePlan | ConnectorAggregatePlan,
): NormalizedModel {
  const datasource = ensureSQLDatasource(schema, datasourceName);

  if (plan.source.datasourceName !== datasourceName) {
    throw new SQLConnectorError(
      "sql_connector_datasource_mismatch",
      `Plan datasource "${plan.source.datasourceName}" does not match connector "${datasourceName}".`,
    );
  }

  if (plan.source.provider !== datasource.provider) {
    throw new SQLConnectorError(
      "sql_connector_datasource_mismatch",
      `Plan provider "${plan.source.provider}" does not match datasource "${datasourceName}".`,
    );
  }

  const model = schema.models[plan.modelName];
  if (!model) {
    throw new SQLConnectorError(
      "sql_connector_model_not_found",
      `Model "${plan.modelName}" was not found in the schema graph.`,
    );
  }

  if (model.source.kind !== "table") {
    throw new SQLConnectorError(
      "sql_connector_source_kind_unsupported",
      `SQL connector only supports source kind "table", but model "${model.name}" uses "${model.source.kind}".`,
    );
  }

  return model;
}

function renderProjection(
  model: NormalizedModel,
  fields: string[],
  provider: "mysql" | "quoted",
): string {
  return fields
    .map((fieldName) => {
      const field = getScalarField(model, fieldName);
      const physicalName = getPhysicalFieldName(field);
      return `${quoteIdentifier(physicalName, provider)} AS ${quoteIdentifier(field.name, provider)}`;
    })
    .join(", ");
}

function renderAggregateProjection(
  model: NormalizedModel,
  selection: ConnectorAggregatePlan["selection"],
  provider: "mysql" | "quoted",
): string {
  const expressions: string[] = [];

  if (selection._count?._all) {
    expressions.push(
      `COUNT(*) AS ${quoteIdentifier(getAggregateAlias("_count", "_all"), provider)}`,
    );
  }

  for (const fieldName of selection._count?.fields ?? []) {
    const field = getScalarField(model, fieldName);
    expressions.push(
      `COUNT(${quoteIdentifier(getPhysicalFieldName(field), provider)}) AS ${quoteIdentifier(getAggregateAlias("_count", fieldName), provider)}`,
    );
  }

  for (const fieldName of selection._min ?? []) {
    expressions.push(
      renderNamedAggregateExpression(model, "_min", fieldName, provider),
    );
  }

  for (const fieldName of selection._max ?? []) {
    expressions.push(
      renderNamedAggregateExpression(model, "_max", fieldName, provider),
    );
  }

  for (const fieldName of selection._sum ?? []) {
    expressions.push(
      renderNamedAggregateExpression(model, "_sum", fieldName, provider),
    );
  }

  for (const fieldName of selection._avg ?? []) {
    expressions.push(
      renderNamedAggregateExpression(model, "_avg", fieldName, provider),
    );
  }

  return expressions.join(", ");
}

function renderNamedAggregateExpression(
  model: NormalizedModel,
  operation: "_min" | "_max" | "_sum" | "_avg",
  fieldName: string,
  provider: "mysql" | "quoted",
): string {
  const field = getScalarField(model, fieldName);
  const functionName =
    operation === "_min"
      ? "MIN"
      : operation === "_max"
        ? "MAX"
        : operation === "_sum"
          ? "SUM"
          : "AVG";

  return `${functionName}(${quoteIdentifier(getPhysicalFieldName(field), provider)}) AS ${quoteIdentifier(getAggregateAlias(operation, fieldName), provider)}`;
}

function renderReturningClause(
  model: NormalizedModel,
  projection: string[],
  provider: "mysql" | "quoted",
): string {
  if (provider === "mysql" || projection.length === 0) {
    return "";
  }

  return ` RETURNING ${renderProjection(model, projection, provider)}`;
}

function renderTableReference(
  model: NormalizedModel,
  provider: "mysql" | "quoted",
): string {
  const tableName = quoteIdentifier(model.source.name, provider);

  if (model.source.schema) {
    return `${quoteIdentifier(model.source.schema, provider)}.${tableName}`;
  }

  return tableName;
}

function renderWhereConditions(
  model: NormalizedModel,
  where: Record<string, unknown>,
  provider: "mysql" | "quoted",
  builder: SQLStringBuilder,
): string[] {
  const conditions: string[] = [];

  for (const [fieldName, expected] of Object.entries(where)) {
    const field = getScalarField(model, fieldName);
    const columnName = quoteIdentifier(getPhysicalFieldName(field), provider);

    if (!isPlainObject(expected)) {
      if (expected === null) {
        conditions.push(`${columnName} IS NULL`);
      } else {
        conditions.push(`${columnName} = ${builder.param(expected)}`);
      }
      continue;
    }

    const fieldConditions: string[] = [];
    const supportedKeys = new Set(["eq", "in", "gt", "gte", "lt", "lte"]);

    for (const operator of Object.keys(expected)) {
      if (!supportedKeys.has(operator)) {
        throw new SQLConnectorError(
          "sql_connector_operator_unsupported",
          `Where operator "${operator}" on field "${model.name}.${fieldName}" is not supported by the SQL connector.`,
        );
      }
    }

    if ("eq" in expected) {
      if (expected.eq === null) {
        fieldConditions.push(`${columnName} IS NULL`);
      } else {
        fieldConditions.push(`${columnName} = ${builder.param(expected.eq)}`);
      }
    }

    if ("in" in expected) {
      const values = Array.isArray(expected.in) ? expected.in : [];
      fieldConditions.push(renderInList(columnName, values, builder));
    }

    if ("gt" in expected) {
      fieldConditions.push(`${columnName} > ${builder.param(expected.gt)}`);
    }

    if ("gte" in expected) {
      fieldConditions.push(`${columnName} >= ${builder.param(expected.gte)}`);
    }

    if ("lt" in expected) {
      fieldConditions.push(`${columnName} < ${builder.param(expected.lt)}`);
    }

    if ("lte" in expected) {
      fieldConditions.push(`${columnName} <= ${builder.param(expected.lte)}`);
    }

    if (fieldConditions.length === 0) {
      throw new SQLConnectorError(
        "sql_connector_operator_unsupported",
        `Where object on field "${model.name}.${fieldName}" does not contain a supported operator.`,
      );
    }

    conditions.push(fieldConditions.length === 1 ? fieldConditions[0] : `(${fieldConditions.join(" AND ")})`);
  }

  return conditions;
}

function renderOrderBy(
  model: NormalizedModel,
  orderBy: unknown,
  provider: "mysql" | "quoted",
): string | null {
  const instructions = normalizeOrderBy(orderBy);
  if (instructions.length === 0) {
    return null;
  }

  return instructions
    .map((instruction) => {
      const field = getScalarField(model, instruction.field);
      return `${quoteIdentifier(getPhysicalFieldName(field), provider)} ${instruction.direction.toUpperCase()}`;
    })
    .join(", ");
}

function renderLimit(
  plan: ConnectorReadPlan,
  builder: SQLStringBuilder,
): string | null {
  let limit = plan.take;

  if (plan.kind === "root" && plan.action === "findUnique" && limit === undefined) {
    limit = 2;
  }

  if (limit === undefined) {
    return null;
  }

  return `LIMIT ${builder.param(limit)}`;
}

function renderOffset(
  plan: ConnectorReadPlan,
  builder: SQLStringBuilder,
): string | null {
  if (plan.skip === undefined) {
    return null;
  }

  return `OFFSET ${builder.param(plan.skip)}`;
}

function renderInCondition(
  model: NormalizedModel,
  fieldName: string,
  values: unknown[],
  provider: "mysql" | "quoted",
  builder: SQLStringBuilder,
): string {
  const field = getScalarField(model, fieldName);
  const columnName = quoteIdentifier(getPhysicalFieldName(field), provider);
  return renderInList(columnName, values, builder);
}

function renderInList(
  columnName: string,
  values: unknown[],
  builder: SQLStringBuilder,
): string {
  if (values.length === 0) {
    return "1 = 0";
  }

  const params = values.map((value) => builder.param(value));
  return `${columnName} IN (${params.join(", ")})`;
}

function normalizeOrderBy(
  orderBy: unknown,
): Array<{ field: string; direction: "asc" | "desc" }> {
  if (Array.isArray(orderBy)) {
    return orderBy.flatMap((entry) => normalizeOrderBy(entry));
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

function getScalarField(model: NormalizedModel, fieldName: string): NormalizedField {
  const field = model.fields[fieldName];

  if (!field) {
    throw new SQLConnectorError(
      "sql_connector_field_not_found",
      `Field "${model.name}.${fieldName}" was not found on model "${model.name}".`,
    );
  }

  if (field.kind === "relation") {
    throw new SQLConnectorError(
      "sql_connector_relation_field_unsupported",
      `Relation field "${model.name}.${fieldName}" cannot be translated into a single-table SQL query.`,
    );
  }

  return field;
}

function getPhysicalFieldName(field: NormalizedField): string {
  return field.mappedName ?? field.name;
}

function quoteIdentifier(
  value: string,
  provider: "mysql" | "quoted",
): string {
  if (provider === "mysql") {
    return `\`${value.replaceAll("`", "``")}\``;
  }

  return `"${value.replaceAll("\"", "\"\"")}"`;
}

function normalizeSQLRow(
  model: NormalizedModel,
  projection: string[],
  row: ConnectorRow,
): ConnectorRow {
  const normalized: ConnectorRow = {};

  for (const fieldName of projection) {
    const field = getScalarField(model, fieldName);
    normalized[fieldName] = normalizeScalarValue(field, row[fieldName]);
  }

  return normalized;
}

function normalizeSQLAggregateResult(
  model: NormalizedModel,
  selection: ConnectorAggregatePlan["selection"],
  row: ConnectorRow,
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
        normalizeNamedAggregateValue(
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
        normalizeNamedAggregateValue(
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
        normalizeNamedAggregateValue(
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
        normalizeNamedAggregateValue(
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

  return normalizeNumber(value);
}

function normalizeNamedAggregateValue(
  model: NormalizedModel,
  fieldName: string,
  operation: "_min" | "_max" | "_sum" | "_avg",
  value: unknown,
): unknown {
  if (value === null || value === undefined) {
    return null;
  }

  if (operation === "_avg") {
    return normalizeNumber(value);
  }

  return normalizeScalarValue(getScalarField(model, fieldName), value);
}

function getAggregateAlias(
  operation: "_count" | "_min" | "_max" | "_sum" | "_avg",
  fieldName: string,
): string {
  return `__umap${operation}_${fieldName}`;
}

function normalizeScalarValue(field: NormalizedField, value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  switch (field.type) {
    case "String":
      return String(value);
    case "Boolean":
      return normalizeBoolean(value);
    case "Int":
    case "Float":
      return normalizeNumber(value);
    case "BigInt":
      return normalizeBigInt(value);
    case "Decimal":
      return normalizeDecimal(value);
    case "DateTime":
      return normalizeDate(value);
    case "Bytes":
      return normalizeBytes(value);
    case "Json":
      return normalizeJson(value);
    default:
      return value;
  }
}

function normalizeBoolean(value: unknown): boolean {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "number") {
    return value !== 0;
  }

  if (typeof value === "bigint") {
    return value !== 0n;
  }

  if (typeof value === "string") {
    const lower = value.toLowerCase();
    if (lower === "true" || lower === "1") {
      return true;
    }

    if (lower === "false" || lower === "0") {
      return false;
    }
  }

  return Boolean(value);
}

function normalizeNumber(value: unknown): number {
  if (typeof value === "number") {
    return value;
  }

  if (typeof value === "bigint") {
    return Number(value);
  }

  if (typeof value === "string") {
    const parsed = Number(value);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }

  return Number(value);
}

function normalizeBigInt(value: unknown): bigint {
  if (typeof value === "bigint") {
    return value;
  }

  if (typeof value === "number" || typeof value === "string") {
    return BigInt(value);
  }

  return BigInt(String(value));
}

function normalizeDecimal(value: unknown): string {
  return normalizeCanonicalDecimal(value);
}

function normalizeDate(value: unknown): Date {
  if (value instanceof Date) {
    return value;
  }

  if (typeof value === "string" || typeof value === "number") {
    return new Date(value);
  }

  return new Date(String(value));
}

function normalizeBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) {
    return value;
  }

  if (typeof Buffer !== "undefined" && value instanceof Buffer) {
    return new Uint8Array(value);
  }

  if (Array.isArray(value)) {
    return new Uint8Array(value);
  }

  return new Uint8Array();
}

function normalizeJson(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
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

class SQLStringBuilder {
  readonly values: unknown[] = [];

  constructor(private readonly provider: "mysql" | "quoted") {}

  param(value: unknown): string {
    this.values.push(value);
    if (this.provider === "mysql") {
      return "?";
    }

    return `$${this.values.length}`;
  }
}
