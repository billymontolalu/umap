import { MongoClient } from "mongodb";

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
import { normalizeCanonicalDecimal } from "./scalar-normalization.ts";

const MONGODB_CONNECTOR_CAPABILITIES: ConnectorCapabilities = {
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
  embeddedWrites: true,
  listReplacementWrites: true,
};

export interface MongoFindCursor {
  toArray(): Promise<ConnectorRow[]>;
}

export interface MongoAggregateCursor {
  toArray(): Promise<ConnectorRow[]>;
}

export interface MongoCollectionClient {
  find(
    filter: Record<string, unknown>,
    options?: MongoFindOptions,
  ): MongoFindCursor;
  aggregate?(pipeline: Record<string, unknown>[]): MongoAggregateCursor;
  insertOne?(document: Record<string, unknown>): Promise<{ insertedId: unknown }>;
  findOneAndUpdate?(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: MongoFindOneAndUpdateOptions,
  ): Promise<{ value: ConnectorRow | null }>;
  findOneAndDelete?(
    filter: Record<string, unknown>,
    options?: MongoFindOneAndDeleteOptions,
  ): Promise<{ value: ConnectorRow | null }>;
}

export interface MongoDatabaseClient {
  collection(name: string): MongoCollectionClient;
}

export interface MongoClientLike {
  db(name: string): MongoDatabaseClient;
}

export interface MongoFindOptions {
  projection?: Record<string, 0 | 1> | undefined;
  sort?: Record<string, 1 | -1> | undefined;
  limit?: number | undefined;
  skip?: number | undefined;
}

export interface MongoFindOneAndUpdateOptions {
  projection?: Record<string, 0 | 1> | undefined;
  returnDocument?: "before" | "after" | undefined;
}

export interface MongoFindOneAndDeleteOptions {
  projection?: Record<string, 0 | 1> | undefined;
}

export interface MongoConnectorOptions {
  schema: NormalizedSchemaGraph;
  datasourceName: string;
  databaseName: string;
  client?: MongoClientLike | undefined;
  connectionString?: string | URL | undefined;
  clientOptions?: Record<string, unknown> | undefined;
}

export interface RenderedMongoReadQuery {
  collectionName: string;
  filter: Record<string, unknown>;
  options: MongoFindOptions;
}

export interface RenderedMongoAggregateQuery {
  collectionName: string;
  pipeline: Record<string, unknown>[];
}

export type MongoConnectorErrorCode =
  | "mongodb_connector_client_not_configured"
  | "mongodb_connector_database_name_missing"
  | "mongodb_connector_datasource_not_found"
  | "mongodb_connector_datasource_mismatch"
  | "mongodb_connector_model_not_found"
  | "mongodb_connector_source_kind_unsupported"
  | "mongodb_connector_field_not_found"
  | "mongodb_connector_relation_field_unsupported"
  | "mongodb_connector_operator_unsupported"
  | "mongodb_connector_aggregate_method_missing"
  | "mongodb_connector_write_method_missing"
  | "mongodb_connector_write_result_missing";

export class MongoConnectorError extends Error {
  readonly code: MongoConnectorErrorCode;

  constructor(code: MongoConnectorErrorCode, message: string) {
    super(message);
    this.name = "MongoConnectorError";
    this.code = code;
  }
}

export class MongoConnector implements Connector {
  readonly providerKind = "mongodb" as const;
  readonly capabilities = MONGODB_CONNECTOR_CAPABILITIES;

  private readonly client: MongoClientLike;

  constructor(private readonly options: MongoConnectorOptions) {
    ensureMongoDatasource(options.schema, options.datasourceName);

    if (!options.databaseName) {
      throw new MongoConnectorError(
        "mongodb_connector_database_name_missing",
        `MongoDB connector for datasource "${options.datasourceName}" requires a database name.`,
      );
    }

    if (options.client) {
      this.client = options.client;
      return;
    }

    if (!options.connectionString) {
      throw new MongoConnectorError(
        "mongodb_connector_client_not_configured",
        `MongoDB connector for datasource "${options.datasourceName}" requires either a client or a connection string.`,
      );
    }

    this.client = createDefaultMongoClient(
      options.connectionString,
      options.clientOptions,
    );
  }

  async executeRead(
    plan: ConnectorReadPlan,
    _ctx: QueryExecutionContext,
  ): Promise<ConnectorRow[]> {
    const model = getMongoModelForPlan(
      this.options.schema,
      this.options.datasourceName,
      plan,
    );
    const rendered = buildMongoReadQuery(
      this.options.schema,
      this.options.datasourceName,
      plan,
    );
    const collection = this.client
      .db(this.options.databaseName)
      .collection(rendered.collectionName);
    const rows = await collection.find(rendered.filter, rendered.options).toArray();

    return rows.map((row) =>
      normalizeMongoRow(this.options.schema, model, plan.projection, row),
    );
  }

  async executeAggregate(
    plan: ConnectorAggregatePlan,
    _ctx: QueryExecutionContext,
  ): Promise<ConnectorAggregateResult> {
    const model = getMongoModelForPlan(
      this.options.schema,
      this.options.datasourceName,
      plan,
    );
    const rendered = buildMongoAggregateQuery(
      this.options.schema,
      this.options.datasourceName,
      plan,
    );
    const collection = this.client
      .db(this.options.databaseName)
      .collection(rendered.collectionName);

    if (!collection.aggregate) {
      throw new MongoConnectorError(
        "mongodb_connector_aggregate_method_missing",
        `MongoDB collection "${rendered.collectionName}" does not implement aggregate().`,
      );
    }

    const rows = await collection.aggregate(rendered.pipeline).toArray();
    return normalizeMongoAggregateResult(
      this.options.schema,
      model,
      plan.selection,
      rows[0] ?? {},
    );
  }

  async executeWrite(
    plan: ConnectorWritePlan,
    _ctx: QueryExecutionContext,
  ): Promise<ConnectorWriteResult> {
    const model = getMongoModelForPlan(
      this.options.schema,
      this.options.datasourceName,
      plan,
    );
    const collection = this.client
      .db(this.options.databaseName)
      .collection(model.source.name);

    if (plan.action === "create") {
      return executeMongoCreate(this.options.schema, model, collection, plan);
    }

    if (plan.action === "update") {
      return executeMongoUpdate(this.options.schema, model, collection, plan);
    }

    return executeMongoDelete(this.options.schema, model, collection, plan);
  }
}

export function buildMongoReadQuery(
  schema: NormalizedSchemaGraph,
  datasourceName: string,
  plan: ConnectorReadPlan,
): RenderedMongoReadQuery {
  const model = getMongoModelForPlan(schema, datasourceName, plan);
  const conditionFragments: Record<string, unknown>[] = [];

  if (plan.kind === "relation") {
    conditionFragments.push(
      buildMongoJoinCondition(schema, model, plan.join.field, plan.join.values),
    );
  }

  if (plan.where) {
    conditionFragments.push(...buildMongoWhereConditions(schema, model, plan.where));
  }

  return {
    collectionName: model.source.name,
    filter: combineMongoConditions(conditionFragments),
    options: buildMongoFindOptions(schema, model, plan),
  };
}

export function buildMongoAggregateQuery(
  schema: NormalizedSchemaGraph,
  datasourceName: string,
  plan: ConnectorAggregatePlan,
): RenderedMongoAggregateQuery {
  const model = getMongoModelForPlan(schema, datasourceName, plan);
  const pipeline: Record<string, unknown>[] = [];
  const match = plan.where
    ? buildMongoWhereFilter(schema, model, plan.where)
    : {};

  if (Object.keys(match).length > 0) {
    pipeline.push({
      $match: match,
    });
  }

  pipeline.push({
    $group: buildMongoAggregateGroup(schema, model, plan.selection),
  });

  return {
    collectionName: model.source.name,
    pipeline,
  };
}

async function executeMongoCreate(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  collection: MongoCollectionClient,
  plan: ConnectorWritePlan,
): Promise<ConnectorWriteResult> {
  if (!collection.insertOne) {
    throw new MongoConnectorError(
      "mongodb_connector_write_method_missing",
      `MongoDB collection "${model.source.name}" does not implement insertOne().`,
    );
  }

  const document = buildMongoWriteDocument(schema, model, plan.data ?? {});
  const insertResult = await collection.insertOne(document);

  if (plan.projection.length === 0) {
    return {
      row: {},
      notFound: false,
    };
  }

  const filter =
    plan.readbackWhere
      ? buildMongoWhereFilter(schema, model, plan.readbackWhere)
      : insertResult.insertedId !== undefined
        ? { _id: insertResult.insertedId }
        : undefined;

  if (!filter) {
    throw new MongoConnectorError(
      "mongodb_connector_write_result_missing",
      `MongoDB create on model "${model.name}" could not determine a readback filter for the inserted document.`,
    );
  }

  const rows = await collection.find(
    filter,
    {
      projection: buildMongoProjection(schema, model, plan.projection),
      limit: 1,
    },
  ).toArray();
  const row = rows[0];

  if (!row) {
    throw new MongoConnectorError(
      "mongodb_connector_write_result_missing",
      `MongoDB create on model "${model.name}" did not return a row for the requested readback payload.`,
    );
  }

  return {
    row: normalizeMongoRow(schema, model, plan.projection, row),
    notFound: false,
  };
}

async function executeMongoUpdate(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  collection: MongoCollectionClient,
  plan: ConnectorWritePlan,
): Promise<ConnectorWriteResult> {
  if (!plan.where) {
    throw new MongoConnectorError(
      "mongodb_connector_write_result_missing",
      `MongoDB update on model "${model.name}" requires a unique where lookup.`,
    );
  }

  const filter = buildMongoWhereFilter(schema, model, plan.where);

  if (!plan.data || Object.keys(plan.data).length === 0) {
    const rows = await collection.find(
      filter,
      {
        projection: buildMongoProjection(schema, model, plan.projection),
        limit: 1,
      },
    ).toArray();
    const row = rows[0];

    return {
      row: row ? normalizeMongoRow(schema, model, plan.projection, row) : null,
      notFound: row === undefined,
    };
  }

  if (!collection.findOneAndUpdate) {
    throw new MongoConnectorError(
      "mongodb_connector_write_method_missing",
      `MongoDB collection "${model.source.name}" does not implement findOneAndUpdate().`,
    );
  }

  const result = await collection.findOneAndUpdate(
    filter,
    {
      $set: buildMongoWriteDocument(schema, model, plan.data),
    },
    {
      projection: buildMongoProjection(schema, model, plan.projection),
      returnDocument: "after",
    },
  );

  if (!result.value) {
    return {
      row: null,
      notFound: true,
    };
  }

  return {
    row: normalizeMongoRow(schema, model, plan.projection, result.value),
    notFound: false,
  };
}

async function executeMongoDelete(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  collection: MongoCollectionClient,
  plan: ConnectorWritePlan,
): Promise<ConnectorWriteResult> {
  if (!plan.where) {
    throw new MongoConnectorError(
      "mongodb_connector_write_result_missing",
      `MongoDB delete on model "${model.name}" requires a unique where lookup.`,
    );
  }

  if (!collection.findOneAndDelete) {
    throw new MongoConnectorError(
      "mongodb_connector_write_method_missing",
      `MongoDB collection "${model.source.name}" does not implement findOneAndDelete().`,
    );
  }

  const result = await collection.findOneAndDelete(
    buildMongoWhereFilter(schema, model, plan.where),
    {
      projection: buildMongoProjection(schema, model, plan.projection),
    },
  );

  if (!result.value) {
    return {
      row: null,
      notFound: true,
    };
  }

  return {
    row: normalizeMongoRow(schema, model, plan.projection, result.value),
    notFound: false,
  };
}

function createDefaultMongoClient(
  connectionString: string | URL,
  clientOptions?: Record<string, unknown> | undefined,
): MongoClientLike {
  if (clientOptions) {
    return new MongoClient(String(connectionString), clientOptions as never);
  }

  return new MongoClient(String(connectionString));
}

function ensureMongoDatasource(
  schema: NormalizedSchemaGraph,
  datasourceName: string,
) {
  const datasource = schema.datasources[datasourceName];

  if (!datasource) {
    throw new MongoConnectorError(
      "mongodb_connector_datasource_not_found",
      `Datasource "${datasourceName}" was not found in the schema graph.`,
    );
  }

  if (datasource.providerKind !== "mongodb") {
    throw new MongoConnectorError(
      "mongodb_connector_datasource_mismatch",
      `Datasource "${datasourceName}" is not a MongoDB datasource.`,
    );
  }

  return datasource;
}

function getMongoModelForPlan(
  schema: NormalizedSchemaGraph,
  datasourceName: string,
  plan: ConnectorReadPlan | ConnectorWritePlan | ConnectorAggregatePlan,
): NormalizedModel {
  const datasource = ensureMongoDatasource(schema, datasourceName);

  if (plan.source.datasourceName !== datasourceName) {
    throw new MongoConnectorError(
      "mongodb_connector_datasource_mismatch",
      `Plan datasource "${plan.source.datasourceName}" does not match connector "${datasourceName}".`,
    );
  }

  if (plan.source.provider !== datasource.provider) {
    throw new MongoConnectorError(
      "mongodb_connector_datasource_mismatch",
      `Plan provider "${plan.source.provider}" does not match datasource "${datasourceName}".`,
    );
  }

  const model = schema.models[plan.modelName];
  if (!model) {
    throw new MongoConnectorError(
      "mongodb_connector_model_not_found",
      `Model "${plan.modelName}" was not found in the schema graph.`,
    );
  }

  if (model.source.kind !== "collection") {
    throw new MongoConnectorError(
      "mongodb_connector_source_kind_unsupported",
      `MongoDB connector only supports source kind "collection", but model "${model.name}" uses "${model.source.kind}".`,
    );
  }

  return model;
}

function buildMongoWhereFilter(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  where: Record<string, unknown>,
): Record<string, unknown> {
  return combineMongoConditions(buildMongoWhereConditions(schema, model, where));
}

function buildMongoFindOptions(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  plan: ConnectorReadPlan,
): MongoFindOptions {
  const options: MongoFindOptions = {};
  const projection = Object.fromEntries(
    plan.projection.map((fieldName) => {
      const field = resolveMongoFieldPath(schema, model, fieldName);
      return [field.physicalPath, 1] as const;
    }),
  );
  const sort = normalizeOrderBy(schema, plan.orderBy, model);
  const limit = resolveMongoLimit(plan);

  if (Object.keys(projection).length > 0) {
    options.projection = projection;
  }

  if (Object.keys(sort).length > 0) {
    options.sort = sort;
  }

  if (limit !== undefined) {
    options.limit = limit;
  }

  if (plan.skip !== undefined) {
    options.skip = plan.skip;
  }

  return options;
}

function buildMongoProjection(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  projection: string[],
): Record<string, 0 | 1> | undefined {
  if (projection.length === 0) {
    return undefined;
  }

  return Object.fromEntries(
    projection.map((fieldName) => {
      const field = resolveMongoFieldPath(schema, model, fieldName);
      return [field.physicalPath, 1] as const;
    }),
  );
}

function buildMongoAggregateGroup(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  selection: ConnectorAggregatePlan["selection"],
): Record<string, unknown> {
  const group: Record<string, unknown> = {
    _id: null,
  };

  if (selection._count?._all) {
    group[getAggregateAlias("_count", "_all")] = {
      $sum: 1,
    };
  }

  for (const fieldName of selection._count?.fields ?? []) {
    const field = resolveMongoFieldPath(schema, model, fieldName);
    group[getAggregateAlias("_count", fieldName)] = {
      $sum: {
        $cond: [
          {
            $ne: [
              {
                $ifNull: [`$${field.physicalPath}`, null],
              },
              null,
            ],
          },
          1,
          0,
        ],
      },
    };
  }

  for (const fieldName of selection._min ?? []) {
    const field = resolveMongoFieldPath(schema, model, fieldName);
    group[getAggregateAlias("_min", fieldName)] = {
      $min: `$${field.physicalPath}`,
    };
  }

  for (const fieldName of selection._max ?? []) {
    const field = resolveMongoFieldPath(schema, model, fieldName);
    group[getAggregateAlias("_max", fieldName)] = {
      $max: `$${field.physicalPath}`,
    };
  }

  for (const fieldName of selection._sum ?? []) {
    const field = resolveMongoFieldPath(schema, model, fieldName);
    group[getAggregateAlias("_sum", fieldName)] = {
      $sum: `$${field.physicalPath}`,
    };
  }

  for (const fieldName of selection._avg ?? []) {
    const field = resolveMongoFieldPath(schema, model, fieldName);
    group[getAggregateAlias("_avg", fieldName)] = {
      $avg: `$${field.physicalPath}`,
    };
  }

  return group;
}

function buildMongoWriteDocument(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  data: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(data).map(([fieldName, value]) => {
      const field = model.fields[fieldName];
      if (!field || field.kind === "relation") {
        throw new MongoConnectorError(
          "mongodb_connector_field_not_found",
          `Field "${model.name}.${fieldName}" was not found on model "${model.name}".`,
        );
      }

      return [getPhysicalFieldName(field), buildMongoStoredValue(schema, field, value)] as const;
    }),
  );
}

function buildMongoStoredValue(
  schema: NormalizedSchemaGraph,
  field: NormalizedField,
  value: unknown,
): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (field.kind !== "type") {
    if (field.arity === "list" && Array.isArray(value)) {
      return [...value];
    }

    return value;
  }

  if (field.arity === "list" && Array.isArray(value)) {
    return value.map((entry) => buildMongoEmbeddedStoredObject(schema, field.type, entry));
  }

  return buildMongoEmbeddedStoredObject(schema, field.type, value);
}

function buildMongoEmbeddedStoredObject(
  schema: NormalizedSchemaGraph,
  typeName: string,
  value: unknown,
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new MongoConnectorError(
      "mongodb_connector_write_result_missing",
      `Embedded MongoDB value for type "${typeName}" wajib berupa object.`,
    );
  }

  const typeDef = schema.types[typeName];
  if (!typeDef) {
    throw new MongoConnectorError(
      "mongodb_connector_field_not_found",
      `Embedded type "${typeName}" was not found in the schema graph.`,
    );
  }

  return Object.fromEntries(
    Object.entries(value).map(([fieldName, nestedValue]) => {
      const field = typeDef.fields[fieldName];
      if (!field || field.kind === "relation") {
        throw new MongoConnectorError(
          "mongodb_connector_field_not_found",
          `Field "${typeName}.${fieldName}" was not found on embedded type "${typeName}".`,
        );
      }

      return [
        getPhysicalFieldName(field),
        buildMongoStoredValue(schema, field, nestedValue),
      ] as const;
    }),
  );
}

function resolveMongoLimit(plan: ConnectorReadPlan): number | undefined {
  if (plan.kind === "root" && plan.action === "findUnique" && plan.take === undefined) {
    return 2;
  }

  return plan.take;
}

function buildMongoJoinCondition(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  fieldName: string,
  values: unknown[],
): Record<string, unknown> {
  const field = resolveMongoFieldPath(schema, model, fieldName);
  return {
    [field.physicalPath]: {
      $in: values,
    },
  };
}

function buildMongoWhereConditions(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  where: Record<string, unknown>,
): Record<string, unknown>[] {
  const conditions: Record<string, unknown>[] = [];

  for (const [fieldName, expected] of Object.entries(where)) {
    const field = resolveMongoFieldPath(schema, model, fieldName);
    const physicalName = field.physicalPath;

    if (isEmbeddedListSomeFilter(expected)) {
      if (field.field.kind !== "type" || field.field.arity !== "list") {
        throw new MongoConnectorError(
          "mongodb_connector_operator_unsupported",
          `Where filter "some" on field "${model.name}.${fieldName}" is only supported for embedded type[] fields.`,
        );
      }

      conditions.push({
        [physicalName]: {
          $elemMatch: buildMongoEmbeddedElementWhere(schema, field.field.type, expected.some),
        },
      });
      continue;
    }

    conditions.push(
      buildMongoScalarCondition(`${model.name}.${fieldName}`, physicalName, expected),
    );
  }

  return conditions;
}

function buildMongoEmbeddedElementWhere(
  schema: NormalizedSchemaGraph,
  typeName: string,
  where: Record<string, unknown>,
): Record<string, unknown> {
  const conditions: Record<string, unknown>[] = [];

  for (const [fieldName, expected] of Object.entries(where)) {
    const field = resolveMongoEmbeddedTypeFieldPath(schema, typeName, fieldName);
    const physicalName = field.physicalPath;

    if (isEmbeddedListSomeFilter(expected)) {
      if (field.field.kind !== "type" || field.field.arity !== "list") {
        throw new MongoConnectorError(
          "mongodb_connector_operator_unsupported",
          `Where filter "some" on embedded field "${typeName}.${fieldName}" is only supported for embedded type[] fields.`,
        );
      }

      conditions.push({
        [physicalName]: {
          $elemMatch: buildMongoEmbeddedElementWhere(schema, field.field.type, expected.some),
        },
      });
      continue;
    }

    conditions.push(
      buildMongoScalarCondition(`${typeName}.${fieldName}`, physicalName, expected),
    );
  }

  return combineMongoConditions(conditions);
}

function buildMongoScalarCondition(
  ownerPath: string,
  physicalName: string,
  expected: unknown,
): Record<string, unknown> {
  if (!isPlainObject(expected)) {
    return {
      [physicalName]: expected,
    };
  }

  const supportedKeys = new Set(["eq", "in", "gt", "gte", "lt", "lte"]);

  for (const operator of Object.keys(expected)) {
    if (!supportedKeys.has(operator)) {
      throw new MongoConnectorError(
        "mongodb_connector_operator_unsupported",
        `Where operator "${operator}" on field "${ownerPath}" is not supported by the MongoDB connector.`,
      );
    }
  }

  const operators: Record<string, unknown> = {};

  if ("eq" in expected) {
    operators.$eq = expected.eq;
  }

  if ("in" in expected) {
    operators.$in = Array.isArray(expected.in) ? expected.in : [];
  }

  if ("gt" in expected) {
    operators.$gt = expected.gt;
  }

  if ("gte" in expected) {
    operators.$gte = expected.gte;
  }

  if ("lt" in expected) {
    operators.$lt = expected.lt;
  }

  if ("lte" in expected) {
    operators.$lte = expected.lte;
  }

  if (Object.keys(operators).length === 0) {
    throw new MongoConnectorError(
      "mongodb_connector_operator_unsupported",
      `Where object on field "${ownerPath}" does not contain a supported operator.`,
    );
  }

  return {
    [physicalName]: operators,
  };
}

function combineMongoConditions(
  conditions: Record<string, unknown>[],
): Record<string, unknown> {
  if (conditions.length === 0) {
    return {};
  }

  if (conditions.length === 1) {
    return conditions[0];
  }

  return {
    $and: conditions,
  };
}

function normalizeOrderBy(
  schema: NormalizedSchemaGraph,
  orderBy: unknown,
  model: NormalizedModel,
): Record<string, 1 | -1> {
  const instructions = normalizeOrderByInstructions(orderBy);

  return Object.fromEntries(
    instructions.map((instruction) => {
      const field = resolveMongoFieldPath(schema, model, instruction.field);
      return [
        field.physicalPath,
        instruction.direction === "asc" ? 1 : -1,
      ] as const;
    }),
  );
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

function resolveMongoFieldPath(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  fieldPath: string,
): { field: NormalizedField; physicalPath: string } {
  const segments = fieldPath.split(".");
  let currentFields = model.fields;
  const physicalSegments: string[] = [];
  let field: NormalizedField | undefined;

  for (const [index, segment] of segments.entries()) {
    field = currentFields[segment];

    if (!field) {
      throw new MongoConnectorError(
        "mongodb_connector_field_not_found",
        `Field "${model.name}.${fieldPath}" was not found on model "${model.name}".`,
      );
    }

    if (field.kind === "relation") {
      throw new MongoConnectorError(
        "mongodb_connector_relation_field_unsupported",
        `Relation field "${model.name}.${fieldPath}" cannot be translated into a single-collection MongoDB query.`,
      );
    }

    physicalSegments.push(getPhysicalFieldName(field));

    if (index === segments.length - 1) {
      break;
    }

    if (field.kind !== "type") {
      throw new MongoConnectorError(
        "mongodb_connector_field_not_found",
        `Field "${model.name}.${fieldPath}" was not found on model "${model.name}".`,
      );
    }

    const typeDef = schema.types[field.type];
    if (!typeDef) {
      throw new MongoConnectorError(
        "mongodb_connector_field_not_found",
        `Embedded type "${field.type}" for field "${model.name}.${fieldPath}" was not found in the schema graph.`,
      );
    }

    currentFields = typeDef.fields;
  }

  return {
    field: field as NormalizedField,
    physicalPath: physicalSegments.join("."),
  };
}

function resolveMongoEmbeddedTypeFieldPath(
  schema: NormalizedSchemaGraph,
  typeName: string,
  fieldPath: string,
): { field: NormalizedField; physicalPath: string } {
  const typeDef = schema.types[typeName];
  if (!typeDef) {
    throw new MongoConnectorError(
      "mongodb_connector_field_not_found",
      `Embedded type "${typeName}" was not found in the schema graph.`,
    );
  }

  const segments = fieldPath.split(".");
  let currentFields = typeDef.fields;
  const physicalSegments: string[] = [];
  let field: NormalizedField | undefined;

  for (const [index, segment] of segments.entries()) {
    field = currentFields[segment];

    if (!field) {
      throw new MongoConnectorError(
        "mongodb_connector_field_not_found",
        `Field "${typeName}.${fieldPath}" was not found on embedded type "${typeName}".`,
      );
    }

    if (field.kind === "relation") {
      throw new MongoConnectorError(
        "mongodb_connector_relation_field_unsupported",
        `Relation field "${typeName}.${fieldPath}" cannot be translated into a MongoDB embedded query.`,
      );
    }

    physicalSegments.push(getPhysicalFieldName(field));

    if (index === segments.length - 1) {
      break;
    }

    if (field.kind !== "type") {
      throw new MongoConnectorError(
        "mongodb_connector_field_not_found",
        `Field "${typeName}.${fieldPath}" was not found on embedded type "${typeName}".`,
      );
    }

    const nestedType = schema.types[field.type];
    if (!nestedType) {
      throw new MongoConnectorError(
        "mongodb_connector_field_not_found",
        `Embedded type "${field.type}" for field "${typeName}.${fieldPath}" was not found in the schema graph.`,
      );
    }

    currentFields = nestedType.fields;
  }

  return {
    field: field as NormalizedField,
    physicalPath: physicalSegments.join("."),
  };
}

function getPhysicalFieldName(field: NormalizedField): string {
  return field.mappedName ?? field.name;
}

function normalizeMongoRow(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  projection: string[],
  row: ConnectorRow,
): ConnectorRow {
  const normalized: ConnectorRow = {};

  for (const fieldName of projection) {
    const field = resolveMongoFieldPath(schema, model, fieldName);
    normalized[fieldName] = normalizeMongoFieldValue(schema, field.field, row[field.physicalPath]);
  }

  return normalized;
}

function normalizeMongoAggregateResult(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  selection: ConnectorAggregatePlan["selection"],
  row: ConnectorRow,
): ConnectorAggregateResult {
  const result: ConnectorAggregateResult = {};

  if (selection._count) {
    const counts: Record<string, number> = {};

    if (selection._count._all) {
      counts._all = normalizeMongoAggregateCountValue(
        row[getAggregateAlias("_count", "_all")],
      );
    }

    for (const fieldName of selection._count.fields) {
      counts[fieldName] = normalizeMongoAggregateCountValue(
        row[getAggregateAlias("_count", fieldName)],
      );
    }

    result._count = counts;
  }

  if (selection._min) {
    result._min = Object.fromEntries(
      selection._min.map((fieldName) => [
        fieldName,
        normalizeMongoNamedAggregateValue(
          schema,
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
        normalizeMongoNamedAggregateValue(
          schema,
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
        normalizeMongoNamedAggregateValue(
          schema,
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
        normalizeMongoNamedAggregateValue(
          schema,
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

function normalizeMongoAggregateCountValue(value: unknown): number {
  if (value === null || value === undefined) {
    return 0;
  }

  return normalizeMongoScalarValue("Int", value) as number;
}

function normalizeMongoNamedAggregateValue(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  fieldName: string,
  operation: "_min" | "_max" | "_sum" | "_avg",
  value: unknown,
): unknown {
  if (value === null || value === undefined) {
    return null;
  }

  if (operation === "_avg") {
    return normalizeMongoScalarValue("Float", value);
  }

  const field = resolveMongoFieldPath(schema, model, fieldName);
  return normalizeMongoFieldValue(schema, field.field, value);
}

function getAggregateAlias(
  operation: "_count" | "_min" | "_max" | "_sum" | "_avg",
  fieldName: string,
): string {
  return `__umap${operation}_${fieldName}`;
}

function normalizeMongoFieldValue(
  schema: NormalizedSchemaGraph,
  field: NormalizedField,
  value: unknown,
): unknown {
  if (value === undefined) {
    if (field.arity === "list") {
      return [];
    }

    if (field.arity === "optional") {
      return null;
    }

    return undefined;
  }

  if (value === null) {
    if (field.arity === "list") {
      return [];
    }

    return null;
  }

  if (field.kind === "type") {
    return normalizeMongoEmbeddedValue(schema, field, value);
  }

  if (field.arity === "list" && Array.isArray(value)) {
    return value.map((item) => normalizeMongoScalarValue(field.type, item));
  }

  return normalizeMongoScalarValue(field.type, value);
}

function normalizeMongoEmbeddedValue(
  schema: NormalizedSchemaGraph,
  field: NormalizedField,
  value: unknown,
): unknown {
  if (field.arity === "list" && Array.isArray(value)) {
    return value.map((entry) => normalizeMongoEmbeddedObject(schema, field.type, entry));
  }

  return normalizeMongoEmbeddedObject(schema, field.type, value);
}

function normalizeMongoEmbeddedObject(
  schema: NormalizedSchemaGraph,
  typeName: string,
  value: unknown,
): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return value;
  }

  const typeDef = schema.types[typeName];
  if (!typeDef) {
    return value;
  }

  const input = value as ConnectorRow;
  const normalized: ConnectorRow = {};

  for (const field of Object.values(typeDef.fields)) {
    const physicalName = getPhysicalFieldName(field);
    normalized[field.name] = normalizeMongoFieldValue(schema, field, input[physicalName]);
  }

  return normalized;
}

function normalizeMongoScalarValue(type: string, value: unknown): unknown {
  switch (type) {
    case "String":
      return normalizeMongoString(value);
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
    default:
      return value;
  }
}

function normalizeMongoString(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (hasMethod(value, "toHexString")) {
    const hexValue = value.toHexString();
    if (typeof hexValue === "string") {
      return hexValue;
    }
  }

  return String(value);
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

  if (hasMethod(value, "toBigInt")) {
    const bigintValue = value.toBigInt();
    if (typeof bigintValue === "bigint") {
      return bigintValue;
    }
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

function hasMethod<TMethodName extends string>(
  value: unknown,
  name: TMethodName,
): value is Record<TMethodName, () => unknown> {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return name in candidate && typeof candidate[name] === "function";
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

function isEmbeddedListSomeFilter(
  value: unknown,
): value is { some: Record<string, unknown> } {
  return isPlainObject(value) && "some" in value && isPlainObject(value.some);
}
