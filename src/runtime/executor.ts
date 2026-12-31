import { schemaContractIdentity } from "../schema/contract-identity.ts";
import { prepareReadRowContract } from "./result-contract.ts";
import { buildQueryPlan } from "../planner/query-plan.ts";
import type {
  BuildQueryPlanInput,
  QueryArgs,
  QueryOrderInstruction,
  QueryPlan,
  QueryPlanNode,
  QueryPlanRelationNode,
  RelationFetchStep,
  RootFetchStep,
} from "../planner/query-plan.ts";
import { buildWritePlan } from "../planner/write-plan.ts";
import type {
  BuildWritePlanInput,
  MutationArgs,
  RootWriteStep,
  WritePlan,
} from "../planner/write-plan.ts";
import type {
  NormalizedField,
  NormalizedModel,
  NormalizedSchemaGraph,
} from "../schema/normalize.ts";
import type {
  ConnectorAggregatePlan,
  ConnectorAggregateResult,
  Connector,
  ConnectorReadPlan,
  ConnectorRegistry,
  ConnectorRow,
  ConnectorWritePlan,
  QueryExecutionContext,
  RelationConnectorReadPlan,
  RootConnectorReadPlan,
} from "./connector.ts";

const EMPTY_EMBEDDED_LIST_ORDER_VALUE = Symbol("umap.empty_embedded_list_order_value");

export interface UMapRuntime {
  readonly contractIdentity?: string;
  findMany(modelName: string, args?: QueryArgs | undefined): Promise<unknown[]>;
  findFirst(modelName: string, args?: QueryArgs | undefined): Promise<unknown | null>;
  findUnique(modelName: string, args: QueryArgs): Promise<unknown | null>;
  page(modelName: string, args: QueryArgs): Promise<UMapPageResult<unknown>>;
  count(modelName: string, args?: SingleSourceCountArgs | undefined): Promise<number>;
  aggregate(modelName: string, args: SingleSourceAggregateArgs): Promise<unknown>;
  create(modelName: string, args: MutationArgs): Promise<unknown>;
  update(modelName: string, args: MutationArgs): Promise<unknown>;
  delete(modelName: string, args: MutationArgs): Promise<unknown>;
}

export interface UMapPageResult<TItem> {
  items: TItem[];
  nextCursor: string | null;
}

export interface SingleSourceCountArgs {
  where?: Record<string, unknown> | undefined;
}

export interface SingleSourceAggregateArgs {
  where?: Record<string, unknown> | undefined;
  _count?: true | Record<string, unknown> | undefined;
  _min?: Record<string, unknown> | undefined;
  _max?: Record<string, unknown> | undefined;
  _sum?: Record<string, unknown> | undefined;
  _avg?: Record<string, unknown> | undefined;
}

export interface CreateUMapRuntimeOptions {
  schema: NormalizedSchemaGraph;
  connectors: ConnectorRegistry;
}

export interface QueryExecutionTrace {
  plan: QueryPlan;
  events: QueryExecutionTraceEvent[];
}

export interface QueryFetchTraceEvent {
  kind: "fetch";
  stepId: string;
  path: string[];
  modelName: string;
  source: RootFetchStep["source"] | RelationFetchStep["source"];
  fetchKind: "root" | "relation";
  action?: RootFetchStep["action"] | undefined;
  parentModelName?: string | undefined;
  relationFieldName?: string | undefined;
  projection: string[];
  where?: Record<string, unknown> | undefined;
  orderBy?: unknown | undefined;
  take?: number | undefined;
  skip?: number | undefined;
  suppressedPagination: boolean;
  parentRowCount?: number | undefined;
  join?: RelationConnectorReadPlan["join"] | undefined;
  executed: boolean;
  rowCount: number;
}

export interface QueryRelationFilterTraceEvent {
  kind: "filter_relation";
  stepId: string;
  path: string[];
  parentModelName: string;
  relationFieldName: string;
  childModelName: string;
  parentRowCountBefore: number;
  childRowCount: number;
  parentRowCountAfter: number;
}

export interface QueryPaginationTraceEvent {
  kind: "apply_root_pagination";
  stepId: string;
  path: string[];
  modelName: string;
  beforeCount: number;
  afterCount: number;
  take?: number | undefined;
  skip?: number | undefined;
}

export interface QueryRootOrderingTraceEvent {
  kind: "apply_root_ordering";
  stepId: string;
  path: string[];
  modelName: string;
  rowCount: number;
  orderBy: unknown;
}

export interface QueryRelationStitchTraceEvent {
  kind: "stitch_relation";
  stepId: string;
  path: string[];
  parentModelName: string;
  relationFieldName: string;
  childModelName: string;
  cardinality: QueryPlanRelationNode["cardinality"];
  parentRowCount: number;
  childRowCount: number;
  join: QueryPlanRelationNode["join"];
}

export interface QueryMaterializeTraceEvent {
  kind: "materialize";
  stepId: string;
  path: string[];
  modelName: string;
  rowCount: number;
  requestedScalarFields: string[];
  relationFieldNames: string[];
}

export type QueryExecutionTraceEvent =
  | QueryFetchTraceEvent
  | QueryRelationFilterTraceEvent
  | QueryPaginationTraceEvent
  | QueryRootOrderingTraceEvent
  | QueryRelationStitchTraceEvent
  | QueryMaterializeTraceEvent;

export interface ExecutePlannedQueryOptions {
  trace?: QueryExecutionTrace | undefined;
}

export type RuntimeExecutionErrorCode =
  | "runtime_connector_not_found"
  | "runtime_connector_provider_mismatch"
  | "runtime_connector_single_source_aggregate_unsupported"
  | "runtime_connector_equality_filter_unsupported"
  | "runtime_connector_in_filter_unsupported"
  | "runtime_connector_comparison_filter_unsupported"
  | "runtime_connector_ordering_unsupported"
  | "runtime_connector_pagination_unsupported"
  | "runtime_connector_write_unsupported"
  | "runtime_connector_create_unsupported"
  | "runtime_connector_update_unsupported"
  | "runtime_connector_delete_unsupported"
  | "runtime_connector_root_selection_after_write_unsupported"
  | "runtime_connector_embedded_write_unsupported"
  | "runtime_connector_list_replacement_write_unsupported"
  | "runtime_fetch_step_not_found"
  | "runtime_join_field_missing"
  | "runtime_join_key_unsupported"
  | "runtime_join_key_type_mismatch"
  | "runtime_composite_join_unsupported"
  | "runtime_required_relation_missing"
  | "runtime_singular_relation_multiple_rows"
  | "runtime_find_unique_multiple_rows"
  | "runtime_relation_pagination_unsupported"
  | "runtime_mutation_not_found"
  | "runtime_single_source_model_not_found"
  | "runtime_single_source_args_invalid"
  | "runtime_single_source_where_field_not_found"
  | "runtime_single_source_where_relation_unsupported"
  | "runtime_single_source_where_embedded_invalid"
  | "runtime_single_source_aggregate_selection_required"
  | "runtime_single_source_aggregate_selector_invalid"
  | "runtime_single_source_aggregate_field_unsupported"
  | "runtime_page_cursor_invalid";

export class RuntimeExecutionError extends Error {
  readonly code: RuntimeExecutionErrorCode;

  constructor(code: RuntimeExecutionErrorCode, message: string) {
    super(message);
    this.name = "RuntimeExecutionError";
    this.code = code;
  }
}

interface ExecutedNodeRow {
  raw: ConnectorRow;
  data: Record<string, unknown>;
}

interface ExecuteNodeInput {
  schema: NormalizedSchemaGraph;
  connectors: ConnectorRegistry;
  stepMap: Map<string, RootFetchStep | RelationFetchStep>;
  node: QueryPlanNode;
  path: string[];
  parentRows?: ConnectorRow[] | undefined;
  relation?: QueryPlanRelationNode | undefined;
  trace?: QueryExecutionTrace | undefined;
}

interface AggregateCapabilityRequirements {
  equalityFilters: boolean;
  inFilters: boolean;
  comparisonFilters: boolean;
  singleSourceAggregates: boolean;
}

interface SingleSourceAggregateOutputSpec {
  countMode: "number" | "object" | undefined;
  selection: ConnectorAggregatePlan["selection"];
}

interface CursorTokenPayload {
  v: 1;
  model: string;
  where?: CursorSerializableValue | undefined;
  orderBy: QueryOrderInstruction[];
  values: CursorSerializableValue[];
}

type CursorSerializableValue =
  | null
  | boolean
  | number
  | string
  | CursorSerializableValue[]
  | { [key: string]: CursorSerializableValue };

interface PageOrderInstruction extends QueryOrderInstruction {
  usesEmbeddedField: boolean;
  usesEmbeddedList: boolean;
}

export function createUMapRuntime(
  options: CreateUMapRuntimeOptions,
): UMapRuntime {
  // Isolate the contract from later mutation/replacement of the caller's graph.
  options = { schema: structuredClone(options.schema), connectors: options.connectors };
  const contractIdentity = schemaContractIdentity(options.schema);
  return {
    get contractIdentity() { return contractIdentity; },
    async findMany(modelName, args) {
      const result = await executeQuery(options.schema, options.connectors, {
        modelName,
        action: "findMany",
        args,
      });

      if (!Array.isArray(result)) {
        throw new RuntimeExecutionError(
          "runtime_find_unique_multiple_rows",
          `findMany for model "${modelName}" returned an invalid non-array result.`,
        );
      }

      return result;
    },

    async findFirst(modelName, args) {
      const result = await executeQuery(options.schema, options.connectors, {
        modelName,
        action: "findFirst",
        args,
      });

      if (Array.isArray(result)) {
        throw new RuntimeExecutionError(
          "runtime_find_unique_multiple_rows",
          `findFirst for model "${modelName}" returned an invalid array result.`,
        );
      }

      return result;
    },

    async findUnique(modelName, args) {
      const result = await executeQuery(options.schema, options.connectors, {
        modelName,
        action: "findUnique",
        args,
      });

      if (Array.isArray(result)) {
        throw new RuntimeExecutionError(
          "runtime_find_unique_multiple_rows",
          `findUnique for model "${modelName}" returned an invalid array result.`,
        );
      }

      return result;
    },

    async page(modelName, args) {
      const result = await executeQuery(options.schema, options.connectors, {
        modelName,
        action: "page",
        args,
      });

      if (
        !isPlainObject(result) ||
        !Array.isArray(result.items) ||
        (result.nextCursor !== null && typeof result.nextCursor !== "string")
      ) {
        throw new RuntimeExecutionError(
          "runtime_page_cursor_invalid",
          `page() for model "${modelName}" returned an invalid page result.`,
        );
      }

      return result as unknown as UMapPageResult<unknown>;
    },

    async count(modelName, args) {
      return executeSingleSourceCount(
        options.schema,
        options.connectors,
        modelName,
        args,
      );
    },

    async aggregate(modelName, args) {
      return executeSingleSourceAggregate(
        options.schema,
        options.connectors,
        modelName,
        args,
      );
    },

    async create(modelName, args) {
      return executeMutation(options.schema, options.connectors, {
        modelName,
        action: "create",
        args,
      });
    },

    async update(modelName, args) {
      return executeMutation(options.schema, options.connectors, {
        modelName,
        action: "update",
        args,
      });
    },

    async delete(modelName, args) {
      return executeMutation(options.schema, options.connectors, {
        modelName,
        action: "delete",
        args,
      });
    },
  };
}

export async function executeQuery(
  schema: NormalizedSchemaGraph,
  connectors: ConnectorRegistry,
  input: BuildQueryPlanInput,
  options: ExecutePlannedQueryOptions = {},
): Promise<unknown[] | unknown | null | UMapPageResult<unknown>> {
  const plan = buildQueryPlan(schema, input);
  return executePlannedQuery(schema, connectors, plan, options);
}

export async function executeMutation(
  schema: NormalizedSchemaGraph,
  connectors: ConnectorRegistry,
  input: BuildWritePlanInput,
): Promise<unknown> {
  const plan = buildWritePlan(schema, input);
  return executePlannedMutation(schema, connectors, plan);
}

export async function executeSingleSourceCount(
  schema: NormalizedSchemaGraph,
  connectors: ConnectorRegistry,
  modelName: string,
  args?: SingleSourceCountArgs | undefined,
): Promise<number> {
  if (args !== undefined) {
    if (!isPlainObject(args)) {
      throw new RuntimeExecutionError(
        "runtime_single_source_args_invalid",
        `singleSource.count() pada model "${modelName}" hanya menerima object args.`,
      );
    }

    assertAllowedSingleSourceArgKeys(modelName, args, ["where"]);
  }

  const countWhere =
    args && "where" in args ? args.where as Record<string, unknown> | undefined : undefined;
  const { plan } = buildSingleSourceAggregatePlan(schema, modelName, {
    where: countWhere,
    _count: true,
  });
  const connector = resolveConnector(connectors, modelName, plan.source);
  assertAggregateConnectorSupport(connector, plan, inferAggregateCapabilityRequirements(plan.where));
  const result = await connector.executeAggregate!(plan, {
    stepId: plan.stepId,
    path: [modelName, "singleSource", "count"],
  });

  return result._count?._all ?? 0;
}

export async function executeSingleSourceAggregate(
  schema: NormalizedSchemaGraph,
  connectors: ConnectorRegistry,
  modelName: string,
  args: SingleSourceAggregateArgs,
): Promise<unknown> {
  const { model, plan, output } = buildSingleSourceAggregatePlan(schema, modelName, args);
  const connector = resolveConnector(connectors, modelName, plan.source);
  assertAggregateConnectorSupport(connector, plan, inferAggregateCapabilityRequirements(plan.where));
  const raw = await connector.executeAggregate!(plan, {
    stepId: plan.stepId,
    path: [modelName, "singleSource", "aggregate"],
  });

  return materializeSingleSourceAggregateResult(model, output, raw);
}

function buildSingleSourceAggregatePlan(
  schema: NormalizedSchemaGraph,
  modelName: string,
  args: SingleSourceAggregateArgs,
): {
  model: NormalizedModel;
  plan: ConnectorAggregatePlan;
  output: SingleSourceAggregateOutputSpec;
} {
  if (!isPlainObject(args)) {
    throw new RuntimeExecutionError(
      "runtime_single_source_args_invalid",
      `singleSource.aggregate() pada model "${modelName}" hanya menerima object args.`,
    );
  }

  assertAllowedSingleSourceArgKeys(modelName, args, [
    "where",
    "_count",
    "_min",
    "_max",
    "_sum",
    "_avg",
  ]);

  const model = getSingleSourceModel(schema, modelName);
  const where = resolveSingleSourceWhere(schema, model, args.where);
  const output = resolveSingleSourceAggregateSelection(model, args);

  return {
    model,
    plan: {
      kind: "root",
      stepId: `single_source_aggregate_${model.name}`,
      modelName: model.name,
      source: model.source,
      where,
      selection: output.selection,
    },
    output,
  };
}

function getSingleSourceModel(
  schema: NormalizedSchemaGraph,
  modelName: string,
): NormalizedModel {
  const model = schema.models[modelName];

  if (!model) {
    throw new RuntimeExecutionError(
      "runtime_single_source_model_not_found",
      `Model "${modelName}" was not found in the schema graph.`,
    );
  }

  return model;
}

function assertAllowedSingleSourceArgKeys(
  modelName: string,
  args: Record<string, unknown>,
  allowedKeys: string[],
): void {
  const allowed = new Set(allowedKeys);

  for (const key of Object.keys(args)) {
    if (allowed.has(key)) {
      continue;
    }

    throw new RuntimeExecutionError(
      "runtime_single_source_args_invalid",
      `singleSource pada model "${modelName}" tidak menerima arg "${key}".`,
    );
  }
}

function resolveSingleSourceWhere(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  where: unknown,
): Record<string, unknown> | undefined {
  if (where === undefined) {
    return undefined;
  }

  if (!isPlainObject(where)) {
    throw new RuntimeExecutionError(
      "runtime_single_source_args_invalid",
      `singleSource.where pada model "${model.name}" wajib berupa object.`,
    );
  }

  const scalarWhere: Record<string, unknown> = {};

  for (const [fieldName, value] of Object.entries(where)) {
    const field = model.fields[fieldName];

    if (!field) {
      throw new RuntimeExecutionError(
        "runtime_single_source_where_field_not_found",
        `Field "${model.name}.${fieldName}" was not found on model "${model.name}".`,
      );
    }

    if (field.kind === "relation") {
      throw new RuntimeExecutionError(
        "runtime_single_source_where_relation_unsupported",
        `singleSource.where pada model "${model.name}" tidak menerima relation field "${fieldName}".`,
      );
    }

    if (field.kind !== "type") {
      scalarWhere[fieldName] = value;
      continue;
    }

    if (!isPlainObject(value)) {
      throw new RuntimeExecutionError(
        "runtime_single_source_where_embedded_invalid",
        `Embedded field "${model.name}.${fieldName}" must be filtered with an object of nested fields.`,
      );
    }

    if (field.arity === "list") {
      scalarWhere[fieldName] = {
        some: normalizeSingleSourceEmbeddedWhere(
          schema,
          model.name,
          field.type,
          [],
          value,
        ),
      };
      continue;
    }

    Object.assign(
      scalarWhere,
      normalizeSingleSourceEmbeddedWhere(
        schema,
        model.name,
        field.type,
        [fieldName],
        value,
      ),
    );
  }

  return Object.keys(scalarWhere).length > 0 ? scalarWhere : undefined;
}

function normalizeSingleSourceEmbeddedWhere(
  schema: NormalizedSchemaGraph,
  ownerName: string,
  typeName: string,
  prefix: string[],
  where: Record<string, unknown>,
): Record<string, unknown> {
  const typeDef = schema.types[typeName];

  if (!typeDef) {
    throw new RuntimeExecutionError(
      "runtime_single_source_where_field_not_found",
      `Embedded type "${typeName}" was not found in the schema graph.`,
    );
  }

  const scalarWhere: Record<string, unknown> = {};

  for (const [fieldName, value] of Object.entries(where)) {
    const field = typeDef.fields[fieldName];
    const fieldPath = `${ownerName}.${[...prefix, fieldName].join(".")}`;

    if (!field) {
      throw new RuntimeExecutionError(
        "runtime_single_source_where_field_not_found",
        `Field "${fieldPath}" was not found.`,
      );
    }

    if (field.kind === "relation") {
      throw new RuntimeExecutionError(
        "runtime_single_source_where_relation_unsupported",
        `singleSource.where pada embedded path "${fieldPath}" tidak menerima relation field.`,
      );
    }

    if (field.kind !== "type") {
      scalarWhere[[...prefix, fieldName].join(".")] = value;
      continue;
    }

    if (!isPlainObject(value)) {
      throw new RuntimeExecutionError(
        "runtime_single_source_where_embedded_invalid",
        `Embedded field "${fieldPath}" must be filtered with an object of nested fields.`,
      );
    }

    if (field.arity === "list") {
      scalarWhere[[...prefix, fieldName].join(".")] = {
        some: normalizeSingleSourceEmbeddedWhere(
          schema,
          ownerName,
          field.type,
          [],
          value,
        ),
      };
      continue;
    }

    Object.assign(
      scalarWhere,
      normalizeSingleSourceEmbeddedWhere(
        schema,
        ownerName,
        field.type,
        [...prefix, fieldName],
        value,
      ),
    );
  }

  return scalarWhere;
}

function resolveSingleSourceAggregateSelection(
  model: NormalizedModel,
  args: SingleSourceAggregateArgs,
): SingleSourceAggregateOutputSpec {
  const selection: ConnectorAggregatePlan["selection"] = {};
  let countMode: "number" | "object" | undefined;

  if (args._count === true) {
    selection._count = {
      _all: true,
      fields: [],
    };
    countMode = "number";
  } else if (args._count !== undefined) {
    if (!isPlainObject(args._count)) {
      throw new RuntimeExecutionError(
        "runtime_single_source_aggregate_selector_invalid",
        `singleSource.aggregate({ _count: ... }) pada model "${model.name}" hanya menerima true atau object selector.`,
      );
    }

    const fields = normalizeAggregateSelectorFields(
      model,
      "_count",
      args._count,
      isCountAggregateField,
    );
    const includeAll = Boolean(args._count._all);

    if (!includeAll && fields.length === 0) {
      throw new RuntimeExecutionError(
        "runtime_single_source_aggregate_selector_invalid",
        `singleSource.aggregate({ _count: ... }) pada model "${model.name}" wajib memilih minimal satu field atau "_all".`,
      );
    }

    selection._count = includeAll
      ? {
        _all: true,
        fields,
      }
      : {
        fields,
      };
    countMode = "object";
  }

  const minSelection = normalizeNamedAggregateSelector(
    model,
    "_min",
    args._min,
    isMinMaxAggregateField,
  );
  if (minSelection) {
    selection._min = minSelection;
  }

  const maxSelection = normalizeNamedAggregateSelector(
    model,
    "_max",
    args._max,
    isMinMaxAggregateField,
  );
  if (maxSelection) {
    selection._max = maxSelection;
  }

  const sumSelection = normalizeNamedAggregateSelector(
    model,
    "_sum",
    args._sum,
    isNumericAggregateField,
  );
  if (sumSelection) {
    selection._sum = sumSelection;
  }

  const avgSelection = normalizeNamedAggregateSelector(
    model,
    "_avg",
    args._avg,
    isNumericAggregateField,
  );
  if (avgSelection) {
    selection._avg = avgSelection;
  }

  if (
    !selection._count &&
    !selection._min &&
    !selection._max &&
    !selection._sum &&
    !selection._avg
  ) {
    throw new RuntimeExecutionError(
      "runtime_single_source_aggregate_selection_required",
      `singleSource.aggregate() pada model "${model.name}" wajib memilih minimal satu selector aggregation.`,
    );
  }

  return {
    countMode,
    selection,
  };
}

function normalizeNamedAggregateSelector(
  model: NormalizedModel,
  selectorName: "_min" | "_max" | "_sum" | "_avg",
  selector: unknown,
  isAllowedField: (field: NormalizedField) => boolean,
): string[] | undefined {
  if (selector === undefined) {
    return undefined;
  }

  if (!isPlainObject(selector)) {
    throw new RuntimeExecutionError(
      "runtime_single_source_aggregate_selector_invalid",
      `singleSource.aggregate({ ${selectorName}: ... }) pada model "${model.name}" hanya menerima object selector.`,
    );
  }

  const fields = normalizeAggregateSelectorFields(
    model,
    selectorName,
    selector,
    isAllowedField,
  );

  if (fields.length === 0) {
    throw new RuntimeExecutionError(
      "runtime_single_source_aggregate_selector_invalid",
      `singleSource.aggregate({ ${selectorName}: ... }) pada model "${model.name}" wajib memilih minimal satu field.`,
    );
  }

  return fields;
}

function normalizeAggregateSelectorFields(
  model: NormalizedModel,
  selectorName: string,
  selector: Record<string, unknown>,
  isAllowedField: (field: NormalizedField) => boolean,
): string[] {
  const fields: string[] = [];

  for (const [fieldName, enabled] of Object.entries(selector)) {
    if (fieldName === "_all") {
      continue;
    }

    const field = model.fields[fieldName];

    if (!field) {
      throw new RuntimeExecutionError(
        "runtime_single_source_aggregate_field_unsupported",
        `Field "${model.name}.${fieldName}" is not a valid ${selectorName} field for single-source aggregation.`,
      );
    }

    if (!enabled) {
      continue;
    }

    if (!isAllowedField(field)) {
      throw new RuntimeExecutionError(
        "runtime_single_source_aggregate_field_unsupported",
        `Field "${model.name}.${fieldName}" is not a valid ${selectorName} field for single-source aggregation.`,
      );
    }

    fields.push(fieldName);
  }

  return fields;
}

function materializeSingleSourceAggregateResult(
  model: NormalizedModel,
  output: SingleSourceAggregateOutputSpec,
  raw: ConnectorAggregateResult,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  if (output.selection._count) {
    if (output.countMode === "number") {
      result._count = raw._count?._all ?? 0;
    } else {
      const countResult: Record<string, number> = {};

      if (output.selection._count._all) {
        countResult._all = raw._count?._all ?? 0;
      }

      for (const fieldName of output.selection._count.fields) {
        countResult[fieldName] = raw._count?.[fieldName] ?? 0;
      }

      result._count = countResult;
    }
  }

  materializeNamedAggregateResult(model, result, "_min", output.selection._min, raw._min);
  materializeNamedAggregateResult(model, result, "_max", output.selection._max, raw._max);
  materializeNamedAggregateResult(model, result, "_sum", output.selection._sum, raw._sum);
  materializeNamedAggregateResult(model, result, "_avg", output.selection._avg, raw._avg);

  return result;
}

function materializeNamedAggregateResult(
  model: NormalizedModel,
  target: Record<string, unknown>,
  key: "_min" | "_max" | "_sum" | "_avg",
  selectedFields: string[] | undefined,
  raw: Record<string, unknown> | undefined,
): void {
  if (!selectedFields) {
    return;
  }

  const aggregateResult: Record<string, unknown> = {};

  for (const fieldName of selectedFields) {
    const field = model.fields[fieldName];
    const value = raw?.[fieldName];
    aggregateResult[fieldName] =
      value === undefined ? null : finalizeAggregateFieldValue(key, field, value);
  }

  target[key] = aggregateResult;
}

function finalizeAggregateFieldValue(
  operation: "_min" | "_max" | "_sum" | "_avg",
  field: NormalizedField | undefined,
  value: unknown,
): unknown {
  if (value === null || field === undefined) {
    return value;
  }

  if (operation === "_avg") {
    return normalizeAggregateAverageValue(value);
  }

  return value;
}

function isCountAggregateField(field: NormalizedField): boolean {
  return field.kind !== "relation";
}

function isMinMaxAggregateField(field: NormalizedField): boolean {
  return (
    field.kind !== "relation" &&
    field.kind !== "type" &&
    field.arity !== "list" &&
    field.type !== "Json" &&
    field.type !== "Bytes"
  );
}

function isNumericAggregateField(field: NormalizedField): boolean {
  return (
    field.kind === "scalar" &&
    field.arity !== "list" &&
    (field.type === "Int" ||
      field.type === "Float" ||
      field.type === "BigInt" ||
      field.type === "Decimal")
  );
}

function normalizeAggregateAverageValue(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === "number") {
    return value;
  }

  if (typeof value === "bigint") {
    return Number(value);
  }

  const parsed = Number(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function inferAggregateCapabilityRequirements(
  where: Record<string, unknown> | undefined,
): AggregateCapabilityRequirements {
  const requirements = {
    equalityFilters: false,
    inFilters: false,
    comparisonFilters: false,
    singleSourceAggregates: true,
  };

  collectAggregateWhereCapabilityRequirements(where, requirements);
  return requirements;
}

function collectAggregateWhereCapabilityRequirements(
  where: Record<string, unknown> | undefined,
  requirements: AggregateCapabilityRequirements,
): void {
  if (!where) {
    return;
  }

  for (const expected of Object.values(where)) {
    collectAggregateWhereValueCapabilityRequirements(expected, requirements);
  }
}

function collectAggregateWhereValueCapabilityRequirements(
  expected: unknown,
  requirements: AggregateCapabilityRequirements,
): void {
  if (isEmbeddedListSomeFilter(expected)) {
    collectAggregateWhereCapabilityRequirements(expected.some, requirements);
    return;
  }

  if (!isPlainObject(expected)) {
    requirements.equalityFilters = true;
    return;
  }

  const keys = Object.keys(expected);

  if (keys.length === 0) {
    return;
  }

  if (keys.includes("eq")) {
    requirements.equalityFilters = true;
  }

  if (keys.includes("in")) {
    requirements.inFilters = true;
  }

  if (
    keys.includes("gt") ||
    keys.includes("gte") ||
    keys.includes("lt") ||
    keys.includes("lte")
  ) {
    requirements.comparisonFilters = true;
  }
}

export async function executeQueryWithTrace(
  schema: NormalizedSchemaGraph,
  connectors: ConnectorRegistry,
  input: BuildQueryPlanInput,
): Promise<{ result: unknown[] | unknown | null | UMapPageResult<unknown>; trace: QueryExecutionTrace }> {
  const plan = buildQueryPlan(schema, input);
  const trace = createQueryExecutionTrace(plan);
  const result = await executePlannedQuery(schema, connectors, plan, { trace });

  return {
    result,
    trace,
  };
}

export async function executePlannedQuery(
  schema: NormalizedSchemaGraph,
  connectors: ConnectorRegistry,
  plan: QueryPlan,
  options: ExecutePlannedQueryOptions = {},
): Promise<unknown[] | unknown | null | UMapPageResult<unknown>> {
  assertPlanJoinContracts(schema, plan);
  assertPlanConnectorSupport(connectors, plan);
  const stepMap = createFetchStepMap(plan);
  const executedRows = await executePlanNode({
    schema,
    connectors,
    stepMap,
    node: plan.root,
    path: [plan.modelName],
    trace: options.trace,
  });

  if (plan.action === "page") {
    return materializePageResult(schema, plan, executedRows);
  }

  if (plan.action === "findUnique") {
    if (executedRows.length > 1) {
      throw new RuntimeExecutionError(
        "runtime_find_unique_multiple_rows",
        `findUnique for model "${plan.modelName}" returned more than one row.`,
      );
    }

    return executedRows[0]?.data ?? null;
  }

  if (plan.action === "findFirst") {
    return executedRows[0]?.data ?? null;
  }

  return executedRows.map((row) => row.data);
}

function materializePageResult(
  schema: NormalizedSchemaGraph,
  plan: QueryPlan,
  executedRows: ExecutedNodeRow[],
): UMapPageResult<unknown> {
  if (!plan.page) {
    throw new RuntimeExecutionError(
      "runtime_page_cursor_invalid",
      `Query plan for model "${plan.modelName}" is missing page metadata.`,
    );
  }

  const pageInstructions = resolvePageOrderInstructions(
    schema,
    plan.modelName,
    plan.page.orderByInstructions,
  );
  const cursorPayload =
    plan.page.cursor === undefined ? undefined : decodeCursorToken(plan.page.cursor);

  if (cursorPayload) {
    assertCursorTokenMatchesPagePlan(plan, cursorPayload);
  }

  const rowsAfterCursor =
    cursorPayload === undefined
      ? executedRows
      : executedRows.filter((row) =>
        compareRowToCursorTuple(row.raw, pageInstructions, cursorPayload.values) > 0
      );
  const window = rowsAfterCursor.slice(0, plan.page.take + 1);
  const hasMore = window.length > plan.page.take;
  const visibleRows = hasMore ? window.slice(0, plan.page.take) : window;

  return {
    items: visibleRows.map((row) => row.data),
    nextCursor:
      hasMore && visibleRows.length > 0
        ? encodeCursorToken(plan, pageInstructions, visibleRows[visibleRows.length - 1]!.raw)
        : null,
  };
}

export async function executePlannedMutation(
  schema: NormalizedSchemaGraph,
  connectors: ConnectorRegistry,
  plan: WritePlan,
): Promise<unknown> {
  assertWritePlanConnectorSupport(connectors, plan);

  const step = plan.steps[0];
  const connector = resolveConnector(connectors, step.modelName, step.source);

  if (!connector.executeWrite) {
    throw new RuntimeExecutionError(
      "runtime_connector_write_unsupported",
      `Connector "${step.source.datasourceName}" for model "${step.modelName}" does not implement executeWrite().`,
    );
  }

  const model = schema.models[step.modelName];
  if (!model) {
    throw new RuntimeExecutionError(
      "runtime_fetch_step_not_found",
      `Model "${step.modelName}" was not found while executing mutation "${step.action}".`,
    );
  }

  const preparedData = prepareMutationData(model, step);
  const connectorPlan: ConnectorWritePlan = {
    kind: "root",
    stepId: step.id,
    modelName: step.modelName,
    source: step.source,
    action: step.action,
    projection: step.projection,
    where: step.where,
    readbackWhere: buildMutationReadbackWhere(model, step, preparedData),
    data: preparedData,
  };
  const ctx: QueryExecutionContext = {
    stepId: step.id,
    path: [step.modelName],
  };
  const result = await connector.executeWrite(connectorPlan, ctx);

  if (result.notFound) {
    throw new RuntimeExecutionError(
      "runtime_mutation_not_found",
      `${step.action} pada model "${step.modelName}" tidak menemukan row untuk unique lookup yang diberikan.`,
    );
  }

  return projectScalarFields(result.row ?? {}, plan.requestedScalarFields);
}

async function executePlanNode(input: ExecuteNodeInput): Promise<ExecutedNodeRow[]> {
  const fetchStep = getFetchStep(input.stepMap, input.node.fetchStepId);
  const connector = resolveConnector(input.connectors, fetchStep.modelName, fetchStep.source,);
  const fetchResult = await fetchRows({
    schema: input.schema,
    connector,
    fetchStep,
    path: input.path,
    parentRows: input.parentRows,
    relation: input.relation,
    suppressRootPagination: fetchStep.kind === "root_fetch" && input.node.filterRelations.length > 0,
  });
  const fields = new Set([
    ...(input.relation?.join.targetFields ?? []),
    ...[...input.node.relations, ...input.node.filterRelations].flatMap(relation => relation.join.parentFields),
  ]);
  const conformRow = prepareReadRowContract(input.schema, input.node.modelName, getReadContractProjection(input.schema, fetchStep));
  let rawRows = fetchResult.rows.map(row => {
    for (const name of fields) {
      if (!Object.hasOwn(row, name)) throw new RuntimeExecutionError("runtime_join_field_missing", `Join field "${input.node.modelName}.${name}" was not returned.`);
      assertDeclaredJoinKey(input.schema.models[input.node.modelName]!.fields[name]!, row[name]);
    }
    return conformRow(row);
  });

  recordTraceEvent(input.trace, {
    kind: "fetch",
    stepId: fetchStep.id,
    path: [...input.path],
    modelName: fetchStep.modelName,
    source: fetchStep.source,
    fetchKind: fetchStep.kind === "root_fetch" ? "root" : "relation",
    action: fetchStep.kind === "root_fetch" ? fetchStep.action : undefined,
    parentModelName: fetchStep.kind === "relation_fetch" ? fetchStep.parentModelName : undefined,
    relationFieldName: fetchStep.kind === "relation_fetch" ? fetchStep.relationFieldName : undefined,
    projection: [...fetchStep.fetchScalarFields],
    where: fetchStep.where,
    orderBy: fetchStep.orderBy,
    take: fetchStep.take,
    skip: fetchStep.skip,
    suppressedPagination: fetchResult.suppressedPagination,
    parentRowCount: input.parentRows?.length,
    join: fetchResult.plan?.kind === "relation" ? fetchResult.plan.join : undefined,
    executed: fetchResult.plan !== null,
    rowCount: rawRows.length,
  });

  for (const relation of input.node.filterRelations) {
    const parentRowCountBefore = rawRows.length;
    const childRows = await executePlanNode({
      schema: input.schema,
      connectors: input.connectors,
      stepMap: input.stepMap,
      node: relation.node,
      path: [...input.path, relation.fieldName],
      parentRows: rawRows,
      relation,
      trace: input.trace,
    });

    rawRows = filterParentRowsByRelation(rawRows, childRows, relation);

    recordTraceEvent(input.trace, {
      kind: "filter_relation",
      stepId: relation.fetchStepId,
      path: [...input.path, relation.fieldName],
      parentModelName: input.node.modelName,
      relationFieldName: relation.fieldName,
      childModelName: relation.targetModelName,
      parentRowCountBefore,
      childRowCount: childRows.length,
      parentRowCountAfter: rawRows.length,
    });
  }

  const needsLocalOrdering =
    hasOrderByInstructions(fetchStep.orderBy) &&
    shouldApplyLocalOrdering(
      input.schema,
      fetchStep,
      input.node.filterRelations.length > 0,
    );
  if (needsLocalOrdering) {
    rawRows = applyFetchOrdering(input.schema, rawRows, fetchStep);

    if (fetchStep.kind === "root_fetch") {
      recordTraceEvent(input.trace, {
        kind: "apply_root_ordering",
        stepId: fetchStep.id,
        path: [...input.path],
        modelName: input.node.modelName,
        rowCount: rawRows.length,
        orderBy: fetchStep.orderBy,
      });
    }
  }

  const needsLocalDistinct =
    fetchStep.kind === "root_fetch" &&
    hasDistinctFields(fetchStep.distinct) &&
    !fetchResult.pushedDownDistinct;
  if (needsLocalDistinct) {
    rawRows = applyRootDistinct(rawRows, fetchStep.distinct);
  }

  const needsLocalPagination =
    (fetchStep.take !== undefined || fetchStep.skip !== undefined) &&
    shouldApplyLocalPagination(
      input.schema,
      connector,
      fetchStep,
      input.node.filterRelations.length > 0,
      fetchResult.pushedDownDistinct,
    );
  if (needsLocalPagination) {
    const beforeCount = rawRows.length;
    rawRows = applyFetchPagination(rawRows, fetchStep);

    if (fetchStep.kind === "root_fetch") {
      recordTraceEvent(input.trace, {
        kind: "apply_root_pagination",
        stepId: fetchStep.id,
        path: [...input.path],
        modelName: input.node.modelName,
        beforeCount,
        afterCount: rawRows.length,
        take: fetchStep.take,
        skip: fetchStep.skip,
      });
    }
  }

  const relationPayloadsByField = new Map<string, unknown[]>();

  for (const relation of input.node.relations) {
    const childRows = await executePlanNode({
      schema: input.schema,
      connectors: input.connectors,
      stepMap: input.stepMap,
      node: relation.node,
      path: [...input.path, relation.fieldName],
      parentRows: rawRows,
      relation,
      trace: input.trace,
    });

    relationPayloadsByField.set(
      relation.fieldName,
      stitchRelationPayloads(rawRows, childRows, relation),
    );

    recordTraceEvent(input.trace, {
      kind: "stitch_relation",
      stepId: relation.stitchStepId,
      path: [...input.path, relation.fieldName],
      parentModelName: input.node.modelName,
      relationFieldName: relation.fieldName,
      childModelName: relation.targetModelName,
      cardinality: relation.cardinality,
      parentRowCount: rawRows.length,
      childRowCount: childRows.length,
      join: relation.join,
    });
  }

  const materializedRows = rawRows.map((rawRow, index) => {
    const data = projectScalarFields(rawRow, input.node.requestedScalarFields);

    for (const relation of input.node.relations) {
      const payloads = relationPayloadsByField.get(relation.fieldName);
      if (payloads) {
        data[relation.fieldName] = payloads[index];
      }
    }

    return {
      raw: rawRow,
      data,
    };
  });

  recordTraceEvent(input.trace, {
    kind: "materialize",
    stepId: input.node.materializeStepId,
    path: [...input.path],
    modelName: input.node.modelName,
    rowCount: materializedRows.length,
    requestedScalarFields: [...input.node.requestedScalarFields],
    relationFieldNames: input.node.relations.map((relation) => relation.fieldName),
  });

  return materializedRows;
}

async function fetchRows(input: {
  schema: NormalizedSchemaGraph;
  connector: Connector;
  fetchStep: RootFetchStep | RelationFetchStep;
  path: string[];
  parentRows?: ConnectorRow[] | undefined;
  relation?: QueryPlanRelationNode | undefined;
  suppressRootPagination?: boolean | undefined;
}): Promise<{
  rows: ConnectorRow[];
  plan: ConnectorReadPlan | null;
  suppressedPagination: boolean;
  pushedDownDistinct: boolean;
}> {
  const suppressedPagination = shouldSuppressPaginationPushdown(
    input.schema,
    input.connector,
    input.fetchStep,
    input.suppressRootPagination,
  );
  const plan = buildConnectorReadPlan(input);
  if (!plan) {
    return {
      rows: [],
      plan: null,
      suppressedPagination,
      pushedDownDistinct: false,
    };
  }

  const ctx: QueryExecutionContext = {
    stepId: input.fetchStep.id,
    path: input.path,
  };

  return {
    rows: await input.connector.executeRead(plan, ctx),
    plan,
    suppressedPagination,
    pushedDownDistinct: plan.kind === "root" && hasDistinctFields(plan.distinct),
  };
}

function getReadContractProjection(schema: NormalizedSchemaGraph, step: RootFetchStep | RelationFetchStep): string[] {
  const fields = schema.models[step.modelName]!.fields;
  return [...new Set([
    ...step.requestedScalarFields,
    ...step.fetchScalarFields.filter(name => fields[name]?.kind !== "type"),
    ...normalizeOrderByInstructions(step.orderBy).map(instruction => instruction.field),
  ])];
}

function buildConnectorReadPlan(input: {
  schema: NormalizedSchemaGraph;
  connector: Connector;
  fetchStep: RootFetchStep | RelationFetchStep;
  parentRows?: ConnectorRow[] | undefined;
  relation?: QueryPlanRelationNode | undefined;
  suppressRootPagination?: boolean | undefined;
}): ConnectorReadPlan | null {
  const suppressedPagination = shouldSuppressPaginationPushdown(
    input.schema,
    input.connector,
    input.fetchStep,
    input.suppressRootPagination,
  );
  const suppressedOrdering = shouldSuppressOrderingPushdown(
    input.schema,
    input.fetchStep,
  );
  const pushedDownDistinct = canPushdownDistinct(
    input.schema,
    input.connector,
    input.fetchStep,
    input.suppressRootPagination,
  );

  if (input.fetchStep.kind === "root_fetch") {
    const plan: RootConnectorReadPlan = {
      kind: "root",
      stepId: input.fetchStep.id,
      modelName: input.fetchStep.modelName,
      source: input.fetchStep.source,
      action: input.fetchStep.action,
      projection: input.fetchStep.fetchScalarFields,
      contractProjection: getReadContractProjection(input.schema, input.fetchStep),
      where: input.fetchStep.where,
      orderBy: suppressedOrdering ? undefined : input.fetchStep.orderBy,
      distinct: pushedDownDistinct ? input.fetchStep.distinct : undefined,
      take: suppressedPagination ? undefined : input.fetchStep.take,
      skip: suppressedPagination ? undefined : input.fetchStep.skip,
    };

    return plan;
  }

  if (!input.relation || !input.parentRows) {
    throw new RuntimeExecutionError(
      "runtime_fetch_step_not_found",
      `Relation fetch step "${input.fetchStep.id}" is missing parent rows.`,
    );
  }

  if (
    input.relation.cardinality === "many" &&
    (input.fetchStep.take !== undefined || input.fetchStep.skip !== undefined)
  ) {
    throw new RuntimeExecutionError(
      "runtime_relation_pagination_unsupported",
      `Pagination on nested many relation "${input.fetchStep.parentModelName}.${input.fetchStep.relationFieldName}" is not supported in the V1 runtime executor.`,
    );
  }

  const join = buildJoinConstraint(input.relation, input.parentRows);
  if (!join) {
    return null;
  }

  const plan: RelationConnectorReadPlan = {
    kind: "relation",
    stepId: input.fetchStep.id,
    modelName: input.fetchStep.modelName,
    source: input.fetchStep.source,
    relationFieldName: input.fetchStep.relationFieldName,
    parentModelName: input.fetchStep.parentModelName,
    projection: input.fetchStep.fetchScalarFields,
    contractProjection: getReadContractProjection(input.schema, input.fetchStep),
    where: input.fetchStep.where,
    orderBy: suppressedOrdering ? undefined : input.fetchStep.orderBy,
    take: suppressedPagination ? undefined : input.fetchStep.take,
    skip: suppressedPagination ? undefined : input.fetchStep.skip,
    join,
  };

  return plan;
}

function assertPlanJoinContracts(schema: NormalizedSchemaGraph, plan: QueryPlan): void {
  for (const step of plan.steps) {
    if (step.kind !== "relation_fetch") continue;
    const parentName = getSingleJoinField(step.join.parentFields, step.relationFieldName);
    const targetName = getSingleJoinField(step.join.targetFields, step.relationFieldName);
    const parent = schema.models[step.parentModelName]!.fields[parentName]!;
    const target = schema.models[step.modelName]!.fields[targetName]!;
    for (const field of [parent, target]) {
      if (field.kind !== "scalar" || field.arity === "list" || !["String", "Int", "BigInt"].includes(field.type)) {
        throw new RuntimeExecutionError("runtime_join_key_unsupported", `Relation "${step.relationFieldName}" requires singular String, Int, or BigInt keys.`);
      }
    }
    if (parent.type !== target.type) throw new RuntimeExecutionError("runtime_join_key_type_mismatch", `Relation "${step.relationFieldName}" has incompatible declared key types.`);
  }
}

function assertDeclaredJoinKey(field: NormalizedField, value: unknown): void {
  assertSupportedJoinKey(value);
  if (value === null || value === undefined) return;
  const expected = field.type === "String" ? "string" : field.type === "Int" ? "number" : "bigint";
  if (typeof value !== expected) throw new RuntimeExecutionError("runtime_join_key_type_mismatch", `Join key "${field.name}" does not match its declared type "${field.type}".`);
}

function assertSupportedJoinKey(value: unknown): void {
  if (value === null || value === undefined || typeof value === "string" ||
    typeof value === "bigint" || (typeof value === "number" && Number.isSafeInteger(value))) {
    return;
  }
  throw new RuntimeExecutionError(
    "runtime_join_key_unsupported",
    "Relation keys must be strings, safe integers, or bigint values; null and undefined never match.",
  );
}

function buildJoinConstraint(
  relation: QueryPlanRelationNode,
  parentRows: ConnectorRow[],
): RelationConnectorReadPlan["join"] | null {
  const parentFieldName = getSingleJoinField(
    relation.join.parentFields,
    relation.fieldName,
  );
  const targetFieldName = getSingleJoinField(
    relation.join.targetFields,
    relation.fieldName,
  );
  const values: unknown[] = [];
  const seen = new Set<unknown>();

  for (const parentRow of parentRows) {
    if (!(parentFieldName in parentRow)) {
      throw new RuntimeExecutionError(
        "runtime_join_field_missing",
        `Parent join field "${relation.join.sourceModelName}.${parentFieldName}" was not found while executing relation "${relation.fieldName}".`,
      );
    }

    const value = parentRow[parentFieldName];
    assertSupportedJoinKey(value);
    if (value === null || value === undefined) {
      continue;
    }

    if (!seen.has(value)) {
      seen.add(value);
      values.push(value);
    }
  }

  if (values.length === 0) {
    return null;
  }

  return {
    field: targetFieldName,
    operator: "in",
    values,
  };
}

function stitchRelationPayloads(
  parentRows: ConnectorRow[],
  childRows: ExecutedNodeRow[],
  relation: QueryPlanRelationNode,
): unknown[] {
  const parentFieldName = getSingleJoinField(
    relation.join.parentFields,
    relation.fieldName,
  );
  const targetFieldName = getSingleJoinField(
    relation.join.targetFields,
    relation.fieldName,
  );
  const bucket = new Map<unknown, ExecutedNodeRow[]>();

  for (const childRow of childRows) {
    if (!(targetFieldName in childRow.raw)) {
      throw new RuntimeExecutionError(
        "runtime_join_field_missing",
        `Target join field "${relation.targetModelName}.${targetFieldName}" was not found while stitching relation "${relation.fieldName}".`,
      );
    }

    const key = childRow.raw[targetFieldName];
    assertSupportedJoinKey(key);
    if (key === null || key === undefined) continue;
    const existing = bucket.get(key);
    if (existing) {
      existing.push(childRow);
    } else {
      bucket.set(key, [childRow]);
    }
  }

  return parentRows.map((parentRow) => {
    if (!(parentFieldName in parentRow)) {
      throw new RuntimeExecutionError(
        "runtime_join_field_missing",
        `Parent join field "${relation.join.sourceModelName}.${parentFieldName}" was not found while stitching relation "${relation.fieldName}".`,
      );
    }

    const key = parentRow[parentFieldName];
    assertSupportedJoinKey(key);
    const matches = bucket.get(key) ?? [];

    if (relation.cardinality === "many") {
      return matches.map((match) => match.data);
    }

    if (matches.length === 0) {
      if (relation.nullable) {
        return null;
      }

      throw new RuntimeExecutionError(
        "runtime_required_relation_missing",
        `Required relation "${relation.join.sourceModelName}.${relation.fieldName}" did not resolve to a target row.`,
      );
    }

    if (matches.length > 1) {
      throw new RuntimeExecutionError(
        "runtime_singular_relation_multiple_rows",
        `Singular relation "${relation.join.sourceModelName}.${relation.fieldName}" resolved to more than one target row.`,
      );
    }

    return matches[0].data;
  });
}

function filterParentRowsByRelation(
  parentRows: ConnectorRow[],
  childRows: ExecutedNodeRow[],
  relation: QueryPlanRelationNode,
): ConnectorRow[] {
  const parentFieldName = getSingleJoinField(
    relation.join.parentFields,
    relation.fieldName,
  );
  const targetFieldName = getSingleJoinField(
    relation.join.targetFields,
    relation.fieldName,
  );
  const matchingKeys = new Set<unknown>();

  for (const childRow of childRows) {
    if (!(targetFieldName in childRow.raw)) {
      throw new RuntimeExecutionError(
        "runtime_join_field_missing",
        `Target join field "${relation.targetModelName}.${targetFieldName}" was not found while filtering relation "${relation.fieldName}".`,
      );
    }

    const key = childRow.raw[targetFieldName];
    assertSupportedJoinKey(key);
    if (key !== null && key !== undefined) matchingKeys.add(key);
  }

  return parentRows.filter((parentRow) => {
    if (!(parentFieldName in parentRow)) {
      throw new RuntimeExecutionError(
        "runtime_join_field_missing",
        `Parent join field "${relation.join.sourceModelName}.${parentFieldName}" was not found while filtering relation "${relation.fieldName}".`,
      );
    }

    const key = parentRow[parentFieldName];
    assertSupportedJoinKey(key);
    return key !== null && key !== undefined && matchingKeys.has(key);
  });
}

function shouldSuppressPaginationPushdown(
  schema: NormalizedSchemaGraph,
  connector: Connector,
  fetchStep: RootFetchStep | RelationFetchStep,
  suppressRootPagination: boolean | undefined,
): boolean {
  return (
    Boolean(suppressRootPagination) ||
    (fetchStep.kind === "root_fetch" && fetchStep.action === "page") ||
    hasEmbeddedListOrderBy(schema, fetchStep.modelName, fetchStep.orderBy) ||
    (hasDistinctFields(fetchStep.kind === "root_fetch" ? fetchStep.distinct : undefined) &&
      (!canPushdownDistinct(schema, connector, fetchStep, suppressRootPagination) ||
        !connector.capabilities.pagination))
  );
}

function shouldSuppressOrderingPushdown(
  schema: NormalizedSchemaGraph,
  fetchStep: RootFetchStep | RelationFetchStep,
): boolean {
  return (
    (fetchStep.kind === "root_fetch" && fetchStep.action === "page") ||
    hasEmbeddedListOrderBy(schema, fetchStep.modelName, fetchStep.orderBy)
  );
}

function shouldApplyLocalOrdering(
  schema: NormalizedSchemaGraph,
  fetchStep: RootFetchStep | RelationFetchStep,
  hasFilterRelations: boolean,
): boolean {
  return (
    (fetchStep.kind === "root_fetch" && fetchStep.action === "page") ||
    (fetchStep.kind === "root_fetch" && hasFilterRelations) ||
    hasEmbeddedListOrderBy(schema, fetchStep.modelName, fetchStep.orderBy)
  );
}

function shouldApplyLocalPagination(
  schema: NormalizedSchemaGraph,
  connector: Connector,
  fetchStep: RootFetchStep | RelationFetchStep,
  hasFilterRelations: boolean,
  pushedDownDistinct: boolean,
): boolean {
  return (
    (fetchStep.kind === "root_fetch" && hasFilterRelations) ||
    hasEmbeddedListOrderBy(schema, fetchStep.modelName, fetchStep.orderBy) ||
    (hasDistinctFields(fetchStep.kind === "root_fetch" ? fetchStep.distinct : undefined) &&
      (!pushedDownDistinct || !connector.capabilities.pagination))
  );
}

function applyFetchPagination(
  rows: ConnectorRow[],
  fetchStep: RootFetchStep | RelationFetchStep,
): ConnectorRow[] {
  let paginatedRows = rows;

  if (fetchStep.skip !== undefined) {
    paginatedRows = paginatedRows.slice(fetchStep.skip);
  }

  if (fetchStep.take !== undefined) {
    paginatedRows = paginatedRows.slice(0, fetchStep.take);
  }

  return paginatedRows;
}

function applyFetchOrdering(
  schema: NormalizedSchemaGraph,
  rows: ConnectorRow[],
  fetchStep: RootFetchStep | RelationFetchStep,
): ConnectorRow[] {
  const instructions = normalizeOrderByInstructions(fetchStep.orderBy).map(
    (instruction) => ({
      ...instruction,
      usesEmbeddedField: orderByPathTraversesEmbeddedField(
        schema,
        fetchStep.modelName,
        instruction.field,
      ),
      usesEmbeddedList: orderByPathTraversesEmbeddedList(
        schema,
        fetchStep.modelName,
        instruction.field,
      ),
    }),
  );
  if (instructions.length === 0) {
    return rows;
  }

  return [...rows].sort((left, right) => {
    for (const instruction of instructions) {
      const leftValue = getOrderByValue(left, instruction);
      const rightValue = getOrderByValue(right, instruction);
      const comparison = instruction.usesEmbeddedField
        ? compareEmbeddedMongoOrderValues(leftValue, rightValue)
        : compareValues(leftValue, rightValue);
      if (comparison !== 0) {
        return instruction.direction === "asc" ? comparison : -comparison;
      }
    }

    return 0;
  });
}

function applyRootDistinct(
  rows: ConnectorRow[],
  distinct: string[] | undefined,
): ConnectorRow[] {
  if (!hasDistinctFields(distinct)) {
    return rows;
  }

  const distinctFields = distinct as string[];
  const seen = new Set<string>();
  const deduped: ConnectorRow[] = [];

  for (const row of rows) {
    const key = canonicalizeCursorValue(
      distinctFields.map((fieldName) =>
        toCursorSerializableValue(getValueAtPath(row, fieldName))
      ),
    );

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(row);
  }

  return deduped;
}

function projectScalarFields(
  row: ConnectorRow,
  fieldNames: string[],
): Record<string, unknown> {
  return projectRowBySelectionTree(row, buildSelectionTree(fieldNames));
}

function buildSelectionTree(
  fieldNames: string[],
): Record<string, true | Record<string, unknown>> {
  const tree: Record<string, true | Record<string, unknown>> = {};

  for (const fieldName of fieldNames) {
    const segments = fieldName.split(".");
    let current = tree;

    segments.forEach((segment, index) => {
      if (index === segments.length - 1) {
        current[segment] = true;
        return;
      }

      const existing = current[segment];
      if (existing === true || existing === undefined) {
        current[segment] = {};
      }

      current = current[segment] as Record<string, true | Record<string, unknown>>;
    });
  }

  return tree;
}

function projectRowBySelectionTree(
  row: ConnectorRow,
  tree: Record<string, true | Record<string, unknown>>,
): Record<string, unknown> {
  const projected: Record<string, unknown> = {};

  for (const [fieldName, node] of Object.entries(tree)) {
    const value = projectSelectionValue(row[fieldName], node);
    if (value !== undefined) {
      projected[fieldName] = value;
    }
  }

  return projected;
}

function projectSelectionValue(
  value: unknown,
  node: true | Record<string, unknown>,
): unknown {
  if (node === true) {
    return value;
  }

  if (value === null || value === undefined) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((entry) =>
      projectSelectionValue(entry, node as Record<string, unknown>),
    );
  }

  if (typeof value !== "object") {
    return value;
  }

  return projectRowBySelectionTree(
    value as ConnectorRow,
    node as Record<string, true | Record<string, unknown>>,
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

function hasOrderByInstructions(orderBy: unknown): boolean {
  return normalizeOrderByInstructions(orderBy).length > 0;
}

function hasDistinctFields(distinct: string[] | undefined): boolean {
  return (distinct?.length ?? 0) > 0;
}

function getValueAtPath(row: ConnectorRow, fieldPath: string): unknown {
  const segments = fieldPath.split(".");
  let current: unknown = row;

  for (const segment of segments) {
    if (typeof current !== "object" || current === null || Array.isArray(current)) {
      return undefined;
    }

    current = (current as ConnectorRow)[segment];
  }

  return current;
}

function getOrderByValue(
  row: ConnectorRow,
  instruction: {
    field: string;
    direction: "asc" | "desc";
    usesEmbeddedField: boolean;
    usesEmbeddedList: boolean;
  },
): unknown {
  if (!instruction.usesEmbeddedList) {
    return getValueAtPath(row, instruction.field);
  }

  return selectRepresentativeOrderByValue(
    collectOrderByCandidateValues(row, instruction.field.split(".")),
    instruction.direction,
  );
}

function collectOrderByCandidateValues(
  current: unknown,
  segments: string[],
): unknown[] {
  if (segments.length === 0) {
    if (current === undefined) {
      return [];
    }

    if (Array.isArray(current)) {
      return current.flatMap((entry) => collectOrderByCandidateValues(entry, []));
    }

    return [current];
  }

  if (Array.isArray(current)) {
    return current.flatMap((entry) =>
      collectOrderByCandidateValues(entry, segments),
    );
  }

  if (typeof current !== "object" || current === null) {
    return [];
  }

  return collectOrderByCandidateValues(
    (current as ConnectorRow)[segments[0]],
    segments.slice(1),
  );
}

function selectRepresentativeOrderByValue(
  values: unknown[],
  direction: "asc" | "desc",
): unknown {
  if (values.length === 0) {
    return EMPTY_EMBEDDED_LIST_ORDER_VALUE;
  }

  let representative = values[0];

  for (const value of values.slice(1)) {
    const comparison = compareValues(value, representative);
    if (
      (direction === "asc" && comparison < 0) ||
      (direction === "desc" && comparison > 0)
    ) {
      representative = value;
    }
  }

  return representative;
}

function compareEmbeddedMongoOrderValues(left: unknown, right: unknown): number {
  if (
    left === EMPTY_EMBEDDED_LIST_ORDER_VALUE ||
    right === EMPTY_EMBEDDED_LIST_ORDER_VALUE
  ) {
    if (left === right) {
      return 0;
    }

    return left === EMPTY_EMBEDDED_LIST_ORDER_VALUE ? -1 : 1;
  }

  const normalizedLeft = left === undefined ? null : left;
  const normalizedRight = right === undefined ? null : right;

  if (normalizedLeft === normalizedRight) {
    return 0;
  }

  if (normalizedLeft === null) {
    return -1;
  }

  if (normalizedRight === null) {
    return 1;
  }

  return compareValues(normalizedLeft, normalizedRight);
}

function compareValues(left: unknown, right: unknown): number {
  if (left === right) {
    return 0;
  }

  if (left instanceof Date && right instanceof Date) {
    return left.getTime() - right.getTime();
  }

  if (typeof left === "number" && typeof right === "number") {
    return left - right;
  }

  if (typeof left === "bigint" && typeof right === "bigint") {
    return left > right ? 1 : -1;
  }

  const leftValue = String(left);
  const rightValue = String(right);

  return leftValue.localeCompare(rightValue);
}

function resolvePageOrderInstructions(
  schema: NormalizedSchemaGraph,
  modelName: string,
  instructions: QueryOrderInstruction[],
): PageOrderInstruction[] {
  return instructions.map((instruction) => ({
    ...instruction,
    usesEmbeddedField: orderByPathTraversesEmbeddedField(
      schema,
      modelName,
      instruction.field,
    ),
    usesEmbeddedList: orderByPathTraversesEmbeddedList(
      schema,
      modelName,
      instruction.field,
    ),
  }));
}

function compareRowToCursorTuple(
  row: ConnectorRow,
  instructions: PageOrderInstruction[],
  cursorValues: CursorSerializableValue[],
): number {
  if (instructions.length !== cursorValues.length) {
    throw new RuntimeExecutionError(
      "runtime_page_cursor_invalid",
      "Opaque cursor tidak cocok dengan jumlah field ordering final query ini.",
    );
  }

  for (const [index, instruction] of instructions.entries()) {
    const rowValue = getOrderByValue(row, instruction);
    const cursorValue = fromCursorSerializableValue(cursorValues[index]);
    const comparison = instruction.usesEmbeddedField
      ? compareEmbeddedMongoOrderValues(rowValue, cursorValue)
      : compareValues(rowValue, cursorValue);

    if (comparison !== 0) {
      return instruction.direction === "asc" ? comparison : -comparison;
    }
  }

  return 0;
}

function assertCursorTokenMatchesPagePlan(
  plan: QueryPlan,
  cursor: CursorTokenPayload,
): void {
  if (!plan.page) {
    throw new RuntimeExecutionError(
      "runtime_page_cursor_invalid",
      `Query plan for model "${plan.modelName}" is missing page metadata.`,
    );
  }

  if (cursor.v !== 1) {
    throw new RuntimeExecutionError(
      "runtime_page_cursor_invalid",
      "Opaque cursor memakai versi format yang tidak didukung.",
    );
  }

  const expectedShape = canonicalizeCursorValue({
    model: plan.page.shape.modelName,
    where: toCursorSerializableValue(plan.page.shape.where),
    orderBy: plan.page.shape.orderBy,
  });
  const actualShape = canonicalizeCursorValue({
    model: cursor.model,
    where: cursor.where,
    orderBy: cursor.orderBy,
  });

  if (expectedShape !== actualShape) {
    throw new RuntimeExecutionError(
      "runtime_page_cursor_invalid",
      `Opaque cursor pada page() model "${plan.modelName}" tidak cocok dengan bentuk query root saat ini.`,
    );
  }

  if (cursor.values.length !== plan.page.orderByInstructions.length) {
    throw new RuntimeExecutionError(
      "runtime_page_cursor_invalid",
      `Opaque cursor pada page() model "${plan.modelName}" tidak cocok dengan ordering final query ini.`,
    );
  }
}

function encodeCursorToken(
  plan: QueryPlan,
  instructions: PageOrderInstruction[],
  row: ConnectorRow,
): string {
  if (!plan.page) {
    throw new RuntimeExecutionError(
      "runtime_page_cursor_invalid",
      `Query plan for model "${plan.modelName}" is missing page metadata.`,
    );
  }

  const payload: CursorTokenPayload = {
    v: 1,
    model: plan.page.shape.modelName,
    where: toCursorSerializableValue(plan.page.shape.where),
    orderBy: plan.page.shape.orderBy,
    values: instructions.map((instruction) =>
      toCursorSerializableValue(getOrderByValue(row, instruction))
    ),
  };

  return `umapc1.${Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")}`;
}

function decodeCursorToken(cursor: string): CursorTokenPayload {
  if (!cursor.startsWith("umapc1.")) {
    throw new RuntimeExecutionError(
      "runtime_page_cursor_invalid",
      "Opaque cursor pada page() memakai prefix yang tidak dikenal.",
    );
  }

  try {
    const encodedPayload = cursor.slice("umapc1.".length);
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as Partial<CursorTokenPayload>;

    if (
      parsed.v !== 1 ||
      typeof parsed.model !== "string" ||
      !Array.isArray(parsed.orderBy) ||
      !Array.isArray(parsed.values)
    ) {
      throw new Error("invalid payload");
    }

    return {
      v: 1,
      model: parsed.model,
      where: parsed.where,
      orderBy: parsed.orderBy.map((instruction) => {
        if (
          !isPlainObject(instruction) ||
          typeof instruction.field !== "string" ||
          (instruction.direction !== "asc" && instruction.direction !== "desc")
        ) {
          throw new Error("invalid orderBy");
        }

        return {
          field: instruction.field,
          direction: instruction.direction,
        };
      }),
      values: parsed.values,
    };
  } catch {
    throw new RuntimeExecutionError(
      "runtime_page_cursor_invalid",
      "Opaque cursor pada page() tidak valid atau gagal didekode.",
    );
  }
}

function toCursorSerializableValue(value: unknown): CursorSerializableValue {
  if (value === undefined) {
    return {
      $type: "Undefined",
    };
  }

  if (value === EMPTY_EMBEDDED_LIST_ORDER_VALUE) {
    return {
      $type: "EmptyEmbeddedListOrderValue",
    };
  }

  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value;
  }

  if (typeof value === "number") {
    if (Number.isFinite(value)) {
      return value;
    }

    return {
      $type: "NonFiniteNumber",
      value: String(value),
    };
  }

  if (typeof value === "bigint") {
    return {
      $type: "BigInt",
      value: value.toString(),
    };
  }

  if (value instanceof Date) {
    return {
      $type: "Date",
      value: value.toISOString(),
    };
  }

  if (value instanceof Uint8Array) {
    return {
      $type: "Bytes",
      value: Buffer.from(value).toString("base64"),
    };
  }

  if (Array.isArray(value)) {
    return value.map((entry) => toCursorSerializableValue(entry));
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, toCursorSerializableValue(value[key])]),
    );
  }

  return {
    $type: "Stringified",
    value: String(value),
  };
}

function fromCursorSerializableValue(value: CursorSerializableValue): unknown {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string"
  ) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((entry) => fromCursorSerializableValue(entry));
  }

  if ("$type" in value && typeof value.$type === "string") {
    switch (value.$type) {
      case "Undefined":
        return undefined;
      case "EmptyEmbeddedListOrderValue":
        return EMPTY_EMBEDDED_LIST_ORDER_VALUE;
      case "BigInt":
        return BigInt(String(value.value));
      case "Date":
        return new Date(String(value.value));
      case "Bytes":
        return Uint8Array.from(Buffer.from(String(value.value), "base64"));
      case "NonFiniteNumber":
        return Number(String(value.value));
      case "Stringified":
        return String(value.value);
      default:
        throw new RuntimeExecutionError(
          "runtime_page_cursor_invalid",
          "Opaque cursor pada page() berisi value marker yang tidak dikenal.",
        );
    }
  }

  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, fromCursorSerializableValue(value[key])]),
  );
}

function canonicalizeCursorValue(value: unknown): string {
  return JSON.stringify(value);
}

function hasEmbeddedListOrderBy(
  schema: NormalizedSchemaGraph,
  modelName: string,
  orderBy: unknown,
): boolean {
  return normalizeOrderByInstructions(orderBy).some((instruction) =>
    orderByPathTraversesEmbeddedList(schema, modelName, instruction.field),
  );
}

function canPushdownDistinct(
  schema: NormalizedSchemaGraph,
  connector: Connector,
  fetchStep: RootFetchStep | RelationFetchStep,
  suppressRootPagination: boolean | undefined,
): boolean {
  return (
    fetchStep.kind === "root_fetch" &&
    hasDistinctFields(fetchStep.distinct) &&
    connector.capabilities.distinct === true &&
    !Boolean(suppressRootPagination) &&
    !hasEmbeddedListOrderBy(schema, fetchStep.modelName, fetchStep.orderBy)
  );
}

function orderByPathTraversesEmbeddedList(
  schema: NormalizedSchemaGraph,
  modelName: string,
  fieldPath: string,
): boolean {
  return getOrderByPathMetadata(schema, modelName, fieldPath).traversesEmbeddedList;
}

function orderByPathTraversesEmbeddedField(
  schema: NormalizedSchemaGraph,
  modelName: string,
  fieldPath: string,
): boolean {
  return getOrderByPathMetadata(schema, modelName, fieldPath).traversesEmbeddedField;
}

function getOrderByPathMetadata(
  schema: NormalizedSchemaGraph,
  modelName: string,
  fieldPath: string,
): {
  traversesEmbeddedField: boolean;
  traversesEmbeddedList: boolean;
} {
  const model = schema.models[modelName];
  if (!model) {
    return {
      traversesEmbeddedField: false,
      traversesEmbeddedList: false,
    };
  }

  const segments = fieldPath.split(".");
  let currentFields = model.fields;
  let traversesEmbeddedField = false;
  let traversesEmbeddedList = false;

  for (const segment of segments) {
    const field = currentFields[segment];

    if (!field) {
      return {
        traversesEmbeddedField,
        traversesEmbeddedList,
      };
    }

    if (field.kind !== "type") {
      return {
        traversesEmbeddedField,
        traversesEmbeddedList,
      };
    }

    traversesEmbeddedField = true;
    if (field.arity === "list") {
      traversesEmbeddedList = true;
    }

    const typeDef = schema.types[field.type];
    if (!typeDef) {
      return {
        traversesEmbeddedField,
        traversesEmbeddedList,
      };
    }

    currentFields = typeDef.fields;
  }

  return {
    traversesEmbeddedField,
    traversesEmbeddedList,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEmbeddedListSomeFilter(
  value: unknown,
): value is { some: Record<string, unknown> } {
  return isPlainObject(value) && "some" in value && isPlainObject(value.some);
}

export function createQueryExecutionTrace(plan: QueryPlan): QueryExecutionTrace {
  return {
    plan,
    events: [],
  };
}

function recordTraceEvent(
  trace: QueryExecutionTrace | undefined,
  event: QueryExecutionTraceEvent,
) {
  trace?.events.push(event);
}

function createFetchStepMap(
  plan: QueryPlan,
): Map<string, RootFetchStep | RelationFetchStep> {
  const stepMap = new Map<string, RootFetchStep | RelationFetchStep>();

  for (const step of plan.steps) {
    if (step.kind === "root_fetch" || step.kind === "relation_fetch") {
      stepMap.set(step.id, step);
    }
  }

  return stepMap;
}

function getFetchStep(
  stepMap: Map<string, RootFetchStep | RelationFetchStep>,
  stepId: string,
): RootFetchStep | RelationFetchStep {
  const step = stepMap.get(stepId);

  if (!step) {
    throw new RuntimeExecutionError(
      "runtime_fetch_step_not_found",
      `Fetch step "${stepId}" was not found in the query plan.`,
    );
  }

  return step;
}

function resolveConnector(
  connectors: ConnectorRegistry,
  modelName: string,
  source:
    | RootFetchStep["source"]
    | RelationFetchStep["source"]
    | RootWriteStep["source"]
    | ConnectorAggregatePlan["source"],
): Connector {
  const connector = connectors[source.datasourceName];

  if (!connector) {
    throw new RuntimeExecutionError(
      "runtime_connector_not_found",
      `No connector is registered for datasource "${source.datasourceName}" used by model "${modelName}".`,
    );
  }

  if (source.providerKind === "unknown" || connector.providerKind !== source.providerKind) {
    throw new RuntimeExecutionError(
      "runtime_connector_provider_mismatch",
      `Connector "${source.datasourceName}" uses provider "${connector.providerKind}", but the schema requires "${source.providerKind}".`,
    );
  }

  return connector;
}

function assertAggregateConnectorSupport(
  connector: Connector,
  plan: ConnectorAggregatePlan,
  requirements: AggregateCapabilityRequirements,
): void {
  if (!connector.capabilities.singleSourceAggregates || !connector.executeAggregate) {
    throw new RuntimeExecutionError(
      "runtime_connector_single_source_aggregate_unsupported",
      `Connector "${plan.source.datasourceName}" for model "${plan.modelName}" does not support single-source aggregation.`,
    );
  }

  if (requirements.equalityFilters && !connector.capabilities.equalityFilters) {
    throw new RuntimeExecutionError(
      "runtime_connector_equality_filter_unsupported",
      `Connector "${plan.source.datasourceName}" for model "${plan.modelName}" does not support equality filters required by single-source aggregation "${plan.stepId}".`,
    );
  }

  if (requirements.inFilters && !connector.capabilities.inFilters) {
    throw new RuntimeExecutionError(
      "runtime_connector_in_filter_unsupported",
      `Connector "${plan.source.datasourceName}" for model "${plan.modelName}" does not support IN filters required by single-source aggregation "${plan.stepId}".`,
    );
  }

  if (requirements.comparisonFilters && !connector.capabilities.comparisonFilters) {
    throw new RuntimeExecutionError(
      "runtime_connector_comparison_filter_unsupported",
      `Connector "${plan.source.datasourceName}" for model "${plan.modelName}" does not support comparison filters required by single-source aggregation "${plan.stepId}".`,
    );
  }
}

function assertPlanConnectorSupport(
  connectors: ConnectorRegistry,
  plan: QueryPlan,
): void {
  for (const step of plan.steps) {
    if (step.kind !== "root_fetch" && step.kind !== "relation_fetch") {
      continue;
    }

    const connector = resolveConnector(connectors, step.modelName, step.source);
    assertConnectorSupportsStep(connector, step);
  }
}

function assertWritePlanConnectorSupport(
  connectors: ConnectorRegistry,
  plan: WritePlan,
): void {
  const step = plan.steps[0];
  const connector = resolveConnector(connectors, step.modelName, step.source);

  if (step.requiredCapabilities.createOne && !connector.capabilities.createOne) {
    throw new RuntimeExecutionError(
      "runtime_connector_create_unsupported",
      `Connector "${step.source.datasourceName}" for model "${step.modelName}" does not support createOne required by mutation "${step.id}".`,
    );
  }

  if (step.requiredCapabilities.updateOne && !connector.capabilities.updateOne) {
    throw new RuntimeExecutionError(
      "runtime_connector_update_unsupported",
      `Connector "${step.source.datasourceName}" for model "${step.modelName}" does not support updateOne required by mutation "${step.id}".`,
    );
  }

  if (step.requiredCapabilities.deleteOne && !connector.capabilities.deleteOne) {
    throw new RuntimeExecutionError(
      "runtime_connector_delete_unsupported",
      `Connector "${step.source.datasourceName}" for model "${step.modelName}" does not support deleteOne required by mutation "${step.id}".`,
    );
  }

  if (
    step.requiredCapabilities.rootSelectionAfterWrite &&
    !connector.capabilities.rootSelectionAfterWrite
  ) {
    throw new RuntimeExecutionError(
      "runtime_connector_root_selection_after_write_unsupported",
      `Connector "${step.source.datasourceName}" for model "${step.modelName}" cannot materialize root payload setelah write.`,
    );
  }

  if (step.requiredCapabilities.embeddedWrites && !connector.capabilities.embeddedWrites) {
    throw new RuntimeExecutionError(
      "runtime_connector_embedded_write_unsupported",
      `Connector "${step.source.datasourceName}" for model "${step.modelName}" does not support embedded replacement writes required by mutation "${step.id}".`,
    );
  }

  if (
    step.requiredCapabilities.listReplacementWrites &&
    !connector.capabilities.listReplacementWrites
  ) {
    throw new RuntimeExecutionError(
      "runtime_connector_list_replacement_write_unsupported",
      `Connector "${step.source.datasourceName}" for model "${step.modelName}" does not support list replacement writes required by mutation "${step.id}".`,
    );
  }
}

function assertConnectorSupportsStep(
  connector: Connector,
  fetchStep: RootFetchStep | RelationFetchStep,
): void {
  if (fetchStep.kind === "relation_fetch" && !connector.capabilities.inFilters) {
    throw new RuntimeExecutionError(
      "runtime_connector_in_filter_unsupported",
      `Connector "${fetchStep.source.datasourceName}" for model "${fetchStep.modelName}" does not support batched IN join filters required by relation fetch "${fetchStep.id}".`,
    );
  }

  if (fetchStep.requiredCapabilities.equalityFilters && !connector.capabilities.equalityFilters) {
    throw new RuntimeExecutionError(
      "runtime_connector_equality_filter_unsupported",
      `Connector "${fetchStep.source.datasourceName}" for model "${fetchStep.modelName}" does not support equality filters required by fetch step "${fetchStep.id}".`,
    );
  }

  if (fetchStep.requiredCapabilities.inFilters && !connector.capabilities.inFilters) {
    throw new RuntimeExecutionError(
      "runtime_connector_in_filter_unsupported",
      `Connector "${fetchStep.source.datasourceName}" for model "${fetchStep.modelName}" does not support IN filters required by fetch step "${fetchStep.id}".`,
    );
  }

  if (
    fetchStep.requiredCapabilities.comparisonFilters &&
    !connector.capabilities.comparisonFilters
  ) {
    throw new RuntimeExecutionError(
      "runtime_connector_comparison_filter_unsupported",
      `Connector "${fetchStep.source.datasourceName}" for model "${fetchStep.modelName}" does not support comparison filters required by fetch step "${fetchStep.id}".`,
    );
  }

  if (fetchStep.requiredCapabilities.ordering && !connector.capabilities.ordering) {
    throw new RuntimeExecutionError(
      "runtime_connector_ordering_unsupported",
      `Connector "${fetchStep.source.datasourceName}" for model "${fetchStep.modelName}" does not support orderBy required by fetch step "${fetchStep.id}".`,
    );
  }

  if (fetchStep.requiredCapabilities.pagination && !connector.capabilities.pagination) {
    throw new RuntimeExecutionError(
      "runtime_connector_pagination_unsupported",
      `Connector "${fetchStep.source.datasourceName}" for model "${fetchStep.modelName}" does not support pagination required by fetch step "${fetchStep.id}".`,
    );
  }
}

function getSingleJoinField(fieldNames: string[], relationFieldName: string): string {
  if (fieldNames.length !== 1) {
    throw new RuntimeExecutionError(
      "runtime_composite_join_unsupported",
      `Composite joins for relation "${relationFieldName}" are not supported in the V1 runtime executor.`,
    );
  }

  return fieldNames[0];
}

function prepareMutationData(
  model: NonNullable<NormalizedSchemaGraph["models"][string]>,
  step: RootWriteStep,
): Record<string, unknown> | undefined {
  if (!step.data) {
    return undefined;
  }

  const prepared: Record<string, unknown> = {};

  for (const [fieldName, value] of Object.entries(step.data)) {
    prepared[fieldName] = cloneWriteValue(value);
  }

  if (step.action === "create") {
    for (const field of Object.values(model.fields)) {
      if (field.kind === "relation") {
        continue;
      }

      if (field.name in prepared) {
        continue;
      }

      if (field.isUpdatedAt) {
        prepared[field.name] = new Date();
        continue;
      }

      if (field.defaultValue !== undefined) {
        const defaultValue = evaluateDefaultValue(field.defaultValue);
        if (defaultValue !== undefined) {
          prepared[field.name] = defaultValue;
        }
      }
    }

    return prepared;
  }

  for (const field of Object.values(model.fields)) {
    if (field.kind === "relation" || !field.isUpdatedAt) {
      continue;
    }

    prepared[field.name] = new Date();
  }

  return prepared;
}

function buildMutationReadbackWhere(
  model: NonNullable<NormalizedSchemaGraph["models"][string]>,
  step: RootWriteStep,
  data: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (step.action === "delete") {
    return step.where;
  }

  if (step.action === "update") {
    if (!step.where) {
      return undefined;
    }

    const [fieldName, originalValue] = Object.entries(step.where)[0] ?? [];
    if (!fieldName) {
      return undefined;
    }

    return {
      [fieldName]:
        data && fieldName in data ? data[fieldName] : originalValue,
    };
  }

  if (!data) {
    return undefined;
  }

  if (model.idFieldName) {
    const idValue = data[model.idFieldName];
    const idField = model.fields[model.idFieldName];
    if (idField && idField.kind !== "type" && idField.kind !== "relation" && idValue !== undefined) {
      return {
        [model.idFieldName]: idValue,
      };
    }
  }

  for (const field of Object.values(model.fields)) {
    if (!field.isUnique || field.kind === "type" || field.kind === "relation") {
      continue;
    }

    if (data[field.name] !== undefined) {
      return {
        [field.name]: data[field.name],
      };
    }
  }

  return undefined;
}

function evaluateDefaultValue(
  value: NonNullable<NonNullable<NormalizedSchemaGraph["models"][string]>["fields"][string]["defaultValue"]>,
): unknown {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (value.kind === "identifier") {
    return value.value;
  }

  if (value.kind === "array") {
    return value.items.map((item) => evaluateDefaultValue(item));
  }

  if (value.kind !== "function_call") {
    return undefined;
  }

  if (value.callee === "now") {
    return new Date();
  }

  if (value.callee === "uuid") {
    return crypto.randomUUID();
  }

  if (value.callee === "cuid") {
    return `c${crypto.randomUUID().replaceAll("-", "")}`;
  }

  return undefined;
}

function cloneWriteValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => cloneWriteValue(entry));
  }

  if (value instanceof Date) {
    return new Date(value.getTime());
  }

  if (typeof value !== "object" || value === null) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, cloneWriteValue(entry)]),
  );
}
