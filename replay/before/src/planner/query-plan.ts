import type {
  NormalizedField,
  NormalizedModel,
  NormalizedSchemaGraph,
  NormalizedSource,
} from "../schema/normalize.ts";

export type QueryAction = "findMany" | "findFirst" | "findUnique" | "page";

export interface QuerySelection {
  [fieldName: string]: QuerySelectionValue;
}

export type QuerySelectionValue = boolean | QueryArgs | QuerySelection;

export interface QueryArgs {
  where?: Record<string, unknown>;
  orderBy?: unknown;
  distinct?: unknown;
  take?: number;
  skip?: number;
  cursor?: string;
  select?: QuerySelection;
  include?: QuerySelection;
}

export interface BuildQueryPlanInput {
  modelName: string;
  action: QueryAction;
  args?: QueryArgs | undefined;
}

export type QuerySelectionMode = "default" | "select" | "include";
export type QueryResultCardinality = "one" | "many";
export type QueryJoinStrategy = "batch_eq";

export interface QueryCapabilityRequirements {
  equalityFilters: boolean;
  inFilters: boolean;
  comparisonFilters: boolean;
  ordering: boolean;
  pagination: boolean;
}

export interface QueryPlan {
  modelName: string;
  action: QueryAction;
  resultCardinality: QueryResultCardinality;
  page?: QueryPagePlan | undefined;
  root: QueryPlanNode;
  steps: QueryPlanStep[];
  completionStepId: string;
}

export interface QueryOrderInstruction {
  field: string;
  direction: "asc" | "desc";
}

export interface QueryPagePlan {
  take: number;
  cursor?: string | undefined;
  orderByInstructions: QueryOrderInstruction[];
  shape: {
    modelName: string;
    where?: Record<string, unknown> | undefined;
    orderBy: QueryOrderInstruction[];
  };
}

export interface QueryPlanNode {
  id: string;
  modelName: string;
  source: NormalizedSource;
  selectionMode: QuerySelectionMode;
  requestedScalarFields: string[];
  fetchScalarFields: string[];
  fetchStepId: string;
  materializeStepId: string;
  relations: QueryPlanRelationNode[];
  filterRelations: QueryPlanRelationNode[];
}

export interface QueryPlanRelationNode {
  fieldName: string;
  targetModelName: string;
  cardinality: QueryResultCardinality;
  nullable: boolean;
  crossSource: boolean;
  join: QueryPlanJoin;
  fetchStepId: string;
  stitchStepId: string;
  materializeStepId: string;
  node: QueryPlanNode;
}

export interface QueryPlanJoin {
  strategy: QueryJoinStrategy;
  sourceModelName: string;
  sourceFieldName: string;
  targetModelName: string;
  targetFieldName?: string | undefined;
  ownerModelName: string;
  ownerFieldName: string;
  parentFields: string[];
  targetFields: string[];
  crossSource: boolean;
}

export interface RootFetchStep {
  kind: "root_fetch";
  id: string;
  dependsOn: [];
  modelName: string;
  source: NormalizedSource;
  action: QueryAction;
  selectionMode: QuerySelectionMode;
  requestedScalarFields: string[];
  fetchScalarFields: string[];
  where?: Record<string, unknown> | undefined;
  orderBy?: unknown | undefined;
  distinct?: string[] | undefined;
  take?: number | undefined;
  skip?: number | undefined;
  requiredCapabilities: QueryCapabilityRequirements;
}

export interface RelationFetchStep {
  kind: "relation_fetch";
  id: string;
  dependsOn: [string];
  modelName: string;
  source: NormalizedSource;
  relationFieldName: string;
  parentModelName: string;
  parentFetchStepId: string;
  selectionMode: QuerySelectionMode;
  requestedScalarFields: string[];
  fetchScalarFields: string[];
  where?: Record<string, unknown> | undefined;
  orderBy?: unknown | undefined;
  take?: number | undefined;
  skip?: number | undefined;
  requiredCapabilities: QueryCapabilityRequirements;
  join: QueryPlanJoin;
}

export interface StitchRelationStep {
  kind: "stitch_relation";
  id: string;
  dependsOn: [string, string];
  parentModelName: string;
  relationFieldName: string;
  parentFetchStepId: string;
  childMaterializeStepId: string;
  childModelName: string;
  cardinality: QueryResultCardinality;
  nullable: boolean;
  crossSource: boolean;
  join: QueryPlanJoin;
}

export interface MaterializeStep {
  kind: "materialize";
  id: string;
  dependsOn: string[];
  modelName: string;
  source: NormalizedSource;
  fetchStepId: string;
  relationFieldNames: string[];
}

export type QueryPlanStep =
  | RootFetchStep
  | RelationFetchStep
  | StitchRelationStep
  | MaterializeStep;

export type QueryPlannerErrorCode =
  | "query_model_not_found"
  | "query_where_field_not_found"
  | "query_where_relation_invalid"
  | "query_where_embedded_invalid"
  | "query_where_embedded_list_unsupported"
  | "query_find_unique_where_required"
  | "query_find_unique_multiple_fields_unsupported"
  | "query_find_unique_relation_unsupported"
  | "query_find_unique_field_not_unique"
  | "query_find_unique_value_invalid"
  | "query_page_order_by_required"
  | "query_page_take_required"
  | "query_page_take_invalid"
  | "query_page_skip_unsupported"
  | "query_page_cursor_invalid"
  | "query_distinct_unsupported"
  | "query_distinct_root_only"
  | "query_distinct_invalid"
  | "query_distinct_order_by_required"
  | "query_distinct_field_not_found"
  | "query_distinct_field_invalid"
  | "query_selection_field_not_found"
  | "query_selection_select_include_conflict"
  | "query_select_empty_embedded"
  | "query_include_on_scalar_field"
  | "query_select_object_on_scalar_field"
  | "query_embedded_selection_invalid"
  | "query_relation_selection_invalid"
  | "query_order_by_field_not_found"
  | "query_order_by_relation_invalid"
  | "query_order_by_direction_invalid"
  | "query_order_by_embedded_invalid"
  | "query_order_by_embedded_list_unsupported"
  | "query_relation_not_found"
  | "query_relation_owner_not_found"
  | "query_relation_inverse_ambiguous"
  | "query_relation_join_field_not_found";

export class QueryPlannerError extends Error {
  readonly code: QueryPlannerErrorCode;

  constructor(code: QueryPlannerErrorCode, message: string) {
    super(message);
    this.name = "QueryPlannerError";
    this.code = code;
  }
}

interface QueryPlanBuilderState {
  nodeCounter: number;
  stepCounter: number;
}

interface RelationRequest {
  fieldName: string;
  args?: QueryArgs | undefined;
}

interface RelationFilterRequest {
  fieldName: string;
  where: Record<string, unknown>;
}

interface SelectionResolution {
  mode: QuerySelectionMode;
  requestedScalarFields: string[];
  relationRequests: RelationRequest[];
}

interface WhereResolution {
  scalarWhere?: Record<string, unknown> | undefined;
  relationFilterRequests: RelationFilterRequest[];
}

interface RelationBuilderContext {
  fieldName: string;
  parentModelName: string;
  parentFetchStepId: string;
  cardinality: QueryResultCardinality;
  join: QueryPlanJoin;
}

interface BuildNodeInput {
  schema: NormalizedSchemaGraph;
  state: QueryPlanBuilderState;
  modelName: string;
  args?: QueryArgs | undefined;
  requiredLocalFields: string[];
  rootAction?: QueryAction | undefined;
  relation?: RelationBuilderContext | undefined;
}

interface BuildNodeResult {
  node: QueryPlanNode;
  steps: QueryPlanStep[];
  fetchStepId: string;
  materializeStepId: string;
}

interface RelationResolution {
  field: NormalizedField;
  join: QueryPlanJoin;
}

export function buildQueryPlan(
  schema: NormalizedSchemaGraph,
  input: BuildQueryPlanInput,
): QueryPlan {
  const rootModel = schema.models[input.modelName];

  if (!rootModel) {
    throw new QueryPlannerError(
      "query_model_not_found",
      `Model "${input.modelName}" was not found in the schema graph.`,
    );
  }

  if (input.action === "findUnique") {
    validateRootFindUniqueWhere(rootModel, input.args?.where);
  }

  if (input.action === "page") {
    validateRootPageArgs(schema, rootModel, input.args);
  }

  const state: QueryPlanBuilderState = {
    nodeCounter: 0,
    stepCounter: 0,
  };

  const result = buildPlanNode({
    schema,
    state,
    modelName: input.modelName,
    args: input.args,
    requiredLocalFields: [],
    rootAction: input.action,
  });

  return {
    modelName: input.modelName,
    action: input.action,
    resultCardinality:
      input.action === "findMany" || input.action === "page" ? "many" : "one",
    page:
      input.action === "page"
        ? buildQueryPagePlan(
          input.modelName,
          input.args,
          getRootFetchStep(result.steps).orderBy,
        )
        : undefined,
    root: result.node,
    steps: result.steps,
    completionStepId: result.materializeStepId,
  };
}

function buildPlanNode(input: BuildNodeInput): BuildNodeResult {
  const model = getModel(input.schema, input.modelName);
  const selection = resolveSelection(input.schema, model, input.args);
  const where = resolveWhere(input.schema, model, input.args?.where);
  const distinct = resolveDistinctForNode(model, input);
  const baseOrderBy = resolveOrderBy(input.schema, model, input.args?.orderBy);
  if (hasDistinctFields(distinct) && !hasOrderByInstructions(baseOrderBy)) {
    throw new QueryPlannerError(
      "query_distinct_order_by_required",
      `${input.rootAction ?? "Query"} pada model "${model.name}" wajib memakai arg "orderBy" saat menggunakan "distinct".`,
    );
  }
  const orderBy =
    !input.relation && input.rootAction === "page"
      ? buildDeterministicRootOrderBy(model, baseOrderBy)
      : !input.relation && hasDistinctFields(distinct)
        ? buildDeterministicRootOrderBy(model, baseOrderBy)
      : baseOrderBy;
  const fetchStepId = nextStepId(
    input.state,
    input.relation ? "relation_fetch" : "root_fetch",
  );
  const nodeId = nextNodeId(input.state);
  const fetchFieldSet = new Set<string>(input.requiredLocalFields);

  for (const fieldPath of selection.requestedScalarFields) {
    fetchFieldSet.add(getTopLevelFieldName(fieldPath));
  }

  for (const fieldPath of collectOrderByFieldPaths(orderBy)) {
    fetchFieldSet.add(getTopLevelFieldName(fieldPath));
  }

  for (const fieldName of distinct ?? []) {
    fetchFieldSet.add(fieldName);
  }

  const filterChildResults: Array<{
    relationField: NormalizedField;
    relationFilterRequest: RelationFilterRequest;
    resolution: RelationResolution;
    result: BuildNodeResult;
  }> = [];
  const childResults: Array<{
    relationField: NormalizedField;
    relationRequest: RelationRequest;
    resolution: RelationResolution;
    result: BuildNodeResult;
  }> = [];

  for (const relationFilterRequest of where.relationFilterRequests) {
    const resolution = resolveRelation(input.schema, model, relationFilterRequest.fieldName);
    for (const fieldName of resolution.join.parentFields) {
      fetchFieldSet.add(fieldName);
    }

    const childResult = buildPlanNode({
      schema: input.schema,
      state: input.state,
      modelName: resolution.field.type,
      args: {
        where: relationFilterRequest.where,
      },
      requiredLocalFields: resolution.join.targetFields,
      relation: {
        fieldName: relationFilterRequest.fieldName,
        parentModelName: model.name,
        parentFetchStepId: fetchStepId,
        cardinality: resolution.field.arity === "list" ? "many" : "one",
        join: resolution.join,
      },
    });

    filterChildResults.push({
      relationField: resolution.field,
      relationFilterRequest,
      resolution,
      result: childResult,
    });
  }

  for (const relationRequest of selection.relationRequests) {
    const resolution = resolveRelation(input.schema, model, relationRequest.fieldName);
    for (const fieldName of resolution.join.parentFields) {
      fetchFieldSet.add(fieldName);
    }

    const childResult = buildPlanNode({
      schema: input.schema,
      state: input.state,
      modelName: resolution.field.type,
      args: relationRequest.args,
      requiredLocalFields: resolution.join.targetFields,
      relation: {
        fieldName: relationRequest.fieldName,
        parentModelName: model.name,
        parentFetchStepId: fetchStepId,
        cardinality: resolution.field.arity === "list" ? "many" : "one",
        join: resolution.join,
      },
    });

    childResults.push({
      relationField: resolution.field,
      relationRequest,
      resolution,
      result: childResult,
    });
  }

  const fetchScalarFields = orderFieldNames(model, Array.from(fetchFieldSet));
  const hasEmbeddedListOrderBy = hasEmbeddedListOrderByPaths(
    input.schema,
    model,
    orderBy,
  );
  const isRootPageAction = !input.relation && input.rootAction === "page";
  const requiresOrderingPushdown =
    hasOrderByInstructions(orderBy) &&
    !hasEmbeddedListOrderBy &&
    !isRootPageAction;
  const requiresPaginationPushdown =
    !isRootPageAction &&
    (input.args?.take !== undefined || input.args?.skip !== undefined)
      ? !hasDistinctFields(distinct) &&
        !hasEmbeddedListOrderBy &&
        (input.relation
          ? input.relation.cardinality === "one"
          : where.relationFilterRequests.length === 0)
      : false;
  const requiredCapabilities = inferQueryCapabilityRequirements({
    where: where.scalarWhere,
    requiresOrderingPushdown,
    relation: input.relation,
    requiresPaginationPushdown,
  });
  const steps: QueryPlanStep[] = [];

  if (input.relation) {
    steps.push({
      kind: "relation_fetch",
      id: fetchStepId,
      dependsOn: [input.relation.parentFetchStepId],
      modelName: model.name,
      source: model.source,
      relationFieldName: input.relation.fieldName,
      parentModelName: input.relation.parentModelName,
      parentFetchStepId: input.relation.parentFetchStepId,
      selectionMode: selection.mode,
      requestedScalarFields: selection.requestedScalarFields,
      fetchScalarFields,
      where: where.scalarWhere,
      orderBy,
      take: isRootPageAction ? undefined : input.args?.take,
      skip: isRootPageAction ? undefined : input.args?.skip,
      requiredCapabilities,
      join: input.relation.join,
    });
  } else if (input.rootAction) {
    steps.push({
      kind: "root_fetch",
      id: fetchStepId,
      dependsOn: [],
      modelName: model.name,
      source: model.source,
      action: input.rootAction,
      selectionMode: selection.mode,
      requestedScalarFields: selection.requestedScalarFields,
      fetchScalarFields,
      where: where.scalarWhere,
      orderBy,
      distinct,
      take: isRootPageAction ? undefined : input.args?.take,
      skip: isRootPageAction ? undefined : input.args?.skip,
      requiredCapabilities,
    });
  }

  const filterRelations: QueryPlanRelationNode[] = [];
  const filterStitchStepIds: string[] = [];
  const relations: QueryPlanRelationNode[] = [];
  const stitchStepIds: string[] = [];

  for (const child of filterChildResults) {
    steps.push(...child.result.steps);

    const stitchStepId = nextStepId(input.state, "stitch_relation");
    const cardinality =
      child.relationField.arity === "list" ? "many" : "one";
    const nullable = child.relationField.arity === "optional";

    steps.push({
      kind: "stitch_relation",
      id: stitchStepId,
      dependsOn: [fetchStepId, child.result.materializeStepId],
      parentModelName: model.name,
      relationFieldName: child.relationFilterRequest.fieldName,
      parentFetchStepId: fetchStepId,
      childMaterializeStepId: child.result.materializeStepId,
      childModelName: child.result.node.modelName,
      cardinality,
      nullable,
      crossSource: child.resolution.join.crossSource,
      join: child.resolution.join,
    });

    filterStitchStepIds.push(stitchStepId);
    filterRelations.push({
      fieldName: child.relationFilterRequest.fieldName,
      targetModelName: child.result.node.modelName,
      cardinality,
      nullable,
      crossSource: child.resolution.join.crossSource,
      join: child.resolution.join,
      fetchStepId: child.result.fetchStepId,
      stitchStepId,
      materializeStepId: child.result.materializeStepId,
      node: child.result.node,
    });
  }

  for (const child of childResults) {
    steps.push(...child.result.steps);

    const stitchStepId = nextStepId(input.state, "stitch_relation");
    const cardinality =
      child.relationField.arity === "list" ? "many" : "one";
    const nullable = child.relationField.arity === "optional";

    steps.push({
      kind: "stitch_relation",
      id: stitchStepId,
      dependsOn: [fetchStepId, child.result.materializeStepId],
      parentModelName: model.name,
      relationFieldName: child.relationRequest.fieldName,
      parentFetchStepId: fetchStepId,
      childMaterializeStepId: child.result.materializeStepId,
      childModelName: child.result.node.modelName,
      cardinality,
      nullable,
      crossSource: child.resolution.join.crossSource,
      join: child.resolution.join,
    });

    stitchStepIds.push(stitchStepId);
    relations.push({
      fieldName: child.relationRequest.fieldName,
      targetModelName: child.result.node.modelName,
      cardinality,
      nullable,
      crossSource: child.resolution.join.crossSource,
      join: child.resolution.join,
      fetchStepId: child.result.fetchStepId,
      stitchStepId,
      materializeStepId: child.result.materializeStepId,
      node: child.result.node,
    });
  }

  const materializeStepId = nextStepId(input.state, "materialize");
  steps.push({
    kind: "materialize",
    id: materializeStepId,
    dependsOn: [fetchStepId, ...filterStitchStepIds, ...stitchStepIds],
    modelName: model.name,
    source: model.source,
    fetchStepId,
    relationFieldNames: [
      ...filterRelations.map((relation) => relation.fieldName),
      ...relations.map((relation) => relation.fieldName),
    ],
  });

  return {
    node: {
      id: nodeId,
      modelName: model.name,
      source: model.source,
      selectionMode: selection.mode,
      requestedScalarFields: selection.requestedScalarFields,
      fetchScalarFields,
      fetchStepId,
      materializeStepId,
      relations,
      filterRelations,
    },
    steps,
    fetchStepId,
    materializeStepId,
  };
}

function resolveSelection(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  args?: QueryArgs,
): SelectionResolution {
  if (args?.select && args.include) {
    throw new QueryPlannerError(
      "query_selection_select_include_conflict",
      `Model "${model.name}" cannot use select and include at the same time.`,
    );
  }

  if (args?.select) {
    validateSelectionKeys(schema, model, args.select);
    return {
      mode: "select",
      requestedScalarFields: resolveSelectedScalarFields(schema, model, args.select),
      relationRequests: resolveRelationRequests(model, args.select, "select"),
    };
  }

  if (args?.include) {
    validateSelectionKeys(schema, model, args.include);
    return {
      mode: "include",
      requestedScalarFields: getScalarFieldNames(schema, model),
      relationRequests: resolveRelationRequests(model, args.include, "include"),
    };
  }

  return {
    mode: "default",
    requestedScalarFields: getScalarFieldNames(schema, model),
    relationRequests: [],
  };
}

function resolveWhere(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  where?: Record<string, unknown>,
): WhereResolution {
  if (!where) {
    return {
      scalarWhere: undefined,
      relationFilterRequests: [],
    };
  }

  const scalarWhere: Record<string, unknown> = {};
  const relationFilterRequests: RelationFilterRequest[] = [];

  for (const [fieldName, value] of Object.entries(where)) {
    const field = model.fields[fieldName];

    if (!field) {
      throw new QueryPlannerError(
        "query_where_field_not_found",
        `Field "${model.name}.${fieldName}" was not found on model "${model.name}".`,
      );
    }

    if (field.kind !== "relation") {
      if (field.kind === "type") {
        if (!isPlainObject(value)) {
          throw new QueryPlannerError(
            "query_where_embedded_invalid",
            `Embedded field "${model.name}.${fieldName}" must be filtered with an object of nested fields.`,
          );
        }

        if (field.arity === "list") {
          scalarWhere[fieldName] = {
            some: normalizeEmbeddedWhere(
              schema,
              model.name,
              field.type,
              [],
              value,
            ),
          };
        } else {
          Object.assign(
            scalarWhere,
            normalizeEmbeddedWhere(
              schema,
              model.name,
              field.type,
              [fieldName],
              value,
            ),
          );
        }
      } else {
        scalarWhere[fieldName] = value;
      }
      continue;
    }

    if (!isPlainObject(value)) {
      throw new QueryPlannerError(
        "query_where_relation_invalid",
        `Relation filter "${model.name}.${fieldName}" must be an object.`,
      );
    }

    relationFilterRequests.push({
      fieldName,
      where: value,
    });
  }

  return {
    scalarWhere: Object.keys(scalarWhere).length > 0 ? scalarWhere : undefined,
    relationFilterRequests,
  };
}

function validateRootFindUniqueWhere(
  model: NormalizedModel,
  where?: Record<string, unknown>,
): void {
  if (!where || Object.keys(where).length === 0) {
    throw new QueryPlannerError(
      "query_find_unique_where_required",
      `findUnique pada model "${model.name}" wajib memakai tepat satu field unique tunggal di where.`,
    );
  }

  const entries = Object.entries(where);
  if (entries.length !== 1) {
    throw new QueryPlannerError(
      "query_find_unique_multiple_fields_unsupported",
      `findUnique pada model "${model.name}" hanya menerima satu field unique tunggal di where pada V1.`,
    );
  }

  const [fieldName, value] = entries[0];
  const field = model.fields[fieldName];

  if (!field) {
    throw new QueryPlannerError(
      "query_where_field_not_found",
      `Field "${model.name}.${fieldName}" was not found on model "${model.name}".`,
    );
  }

  if (field.kind === "relation") {
    throw new QueryPlannerError(
      "query_find_unique_relation_unsupported",
      `findUnique pada model "${model.name}" tidak menerima relation field "${fieldName}" di where.`,
    );
  }

  if (field.kind === "type") {
    throw new QueryPlannerError(
      "query_find_unique_field_not_unique",
      `Field "${model.name}.${fieldName}" adalah embedded field dan tidak valid untuk findUnique di V1.`,
    );
  }

  if (!field.isUnique) {
    throw new QueryPlannerError(
      "query_find_unique_field_not_unique",
      `Field "${model.name}.${fieldName}" bukan field unique tunggal yang valid untuk findUnique di V1.`,
    );
  }

  if (isPlainObject(value)) {
    throw new QueryPlannerError(
      "query_find_unique_value_invalid",
      `findUnique pada model "${model.name}" hanya menerima literal scalar pada where.${fieldName} di V1.`,
    );
  }
}

function validateRootPageArgs(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  args?: QueryArgs,
): void {
  const take = args?.take;

  if (take === undefined) {
    throw new QueryPlannerError(
      "query_page_take_required",
      `page() pada model "${model.name}" wajib memakai arg "take" bernilai integer positif.`,
    );
  }

  if (!Number.isInteger(take) || take <= 0) {
    throw new QueryPlannerError(
      "query_page_take_invalid",
      `page() pada model "${model.name}" hanya menerima "take" integer positif.`,
    );
  }

  if (args?.skip !== undefined) {
    throw new QueryPlannerError(
      "query_page_skip_unsupported",
      `page() pada model "${model.name}" tidak menerima arg "skip".`,
    );
  }

  if (args?.cursor !== undefined && typeof args.cursor !== "string") {
    throw new QueryPlannerError(
      "query_page_cursor_invalid",
      `page() pada model "${model.name}" hanya menerima "cursor" string opaque.`,
    );
  }

  const orderBy = resolveOrderBy(schema, model, args?.orderBy);
  if (!hasOrderByInstructions(orderBy)) {
    throw new QueryPlannerError(
      "query_page_order_by_required",
      `page() pada model "${model.name}" wajib memakai arg "orderBy".`,
    );
  }
}

function buildQueryPagePlan(
  modelName: string,
  args: QueryArgs | undefined,
  effectiveOrderBy: unknown,
): QueryPagePlan {
  return {
    take: args?.take as number,
    cursor: args?.cursor,
    orderByInstructions: normalizeOrderByInstructions(effectiveOrderBy),
    shape: {
      modelName,
      where: args?.where,
      orderBy: normalizeOrderByInstructions(effectiveOrderBy),
    },
  };
}

function resolveSelectedScalarFields(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  selection: QuerySelection,
): string[] {
  const scalarFields: string[] = [];

  for (const fieldName of getModelFieldNames(model)) {
    const selectedValue = selection[fieldName];
    if (!selectedValue) {
      continue;
    }

    const field = model.fields[fieldName];
    if (!field || field.kind === "relation") {
      continue;
    }

    if (field.kind === "type") {
      scalarFields.push(
        ...resolveSelectedEmbeddedScalarFields(
          schema,
          field.type,
          selectedValue,
          [fieldName],
          `${model.name}.${fieldName}`,
        ),
      );
      continue;
    }

    if (isPlainObject(selectedValue)) {
      throw new QueryPlannerError(
        "query_select_object_on_scalar_field",
        `Field "${model.name}.${fieldName}" is a scalar field and does not accept nested args.`,
      );
    }

    scalarFields.push(fieldName);
  }

  return scalarFields;
}

function resolveRelationRequests(
  model: NormalizedModel,
  selection: QuerySelection,
  mode: Exclude<QuerySelectionMode, "default">,
): RelationRequest[] {
  const relations: RelationRequest[] = [];

  for (const fieldName of getModelFieldNames(model)) {
    const selectedValue = selection[fieldName];
    if (!selectedValue) {
      continue;
    }

    const field = model.fields[fieldName];
    if (!field) {
      continue;
    }

    if (field.kind !== "relation") {
      if (mode === "include") {
        throw new QueryPlannerError(
          "query_include_on_scalar_field",
          `Field "${model.name}.${fieldName}" is a scalar field and cannot be used inside include.`,
        );
      }

      continue;
    }

    relations.push({
      fieldName,
      args: normalizeNestedArgs(model.name, fieldName, selectedValue),
    });
  }

  return relations;
}

function normalizeNestedArgs(
  modelName: string,
  fieldName: string,
  selectedValue: QuerySelectionValue,
): QueryArgs | undefined {
  if (typeof selectedValue === "boolean") {
    return undefined;
  }

  if (!isPlainObject(selectedValue)) {
    throw new QueryPlannerError(
      "query_relation_selection_invalid",
      `Relation field "${modelName}.${fieldName}" only accepts a boolean or a nested query args object.`,
    );
  }

  return selectedValue;
}

function validateSelectionKeys(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  selection: QuerySelection,
): void {
  for (const [fieldName, selectedValue] of Object.entries(selection)) {
    const field = model.fields[fieldName];

    if (!field) {
      throw new QueryPlannerError(
        "query_selection_field_not_found",
        `Field "${model.name}.${fieldName}" was not found on model "${model.name}".`,
      );
    }

    if (field.kind !== "type") {
      continue;
    }

    if (typeof selectedValue === "boolean") {
      continue;
    }

    if (!isPlainObject(selectedValue)) {
      throw new QueryPlannerError(
        "query_embedded_selection_invalid",
        `Embedded field "${model.name}.${fieldName}" only accepts a boolean or a nested select object.`,
      );
    }

    validateEmbeddedSelectionKeys(
      schema,
      field.type,
      selectedValue,
      `${model.name}.${fieldName}`,
    );
  }
}

function resolveRelation(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  fieldName: string,
): RelationResolution {
  const field = model.fields[fieldName];

  if (!field || field.kind !== "relation" || !field.relation) {
    throw new QueryPlannerError(
      "query_relation_not_found",
      `Field "${model.name}.${fieldName}" is not a valid relation field.`,
    );
  }

  const targetModel = getModel(schema, field.type);
  const oppositeFieldName = findOppositeRelationFieldName(schema, model, field, targetModel);

  if (field.relation.owner) {
    assertJoinFieldsExist(model, field.relation.sourceFields, model.name, fieldName);
    assertJoinFieldsExist(
      targetModel,
      field.relation.targetFields,
      targetModel.name,
      oppositeFieldName ?? field.type,
    );

    return {
      field,
      join: {
        strategy: "batch_eq",
        sourceModelName: model.name,
        sourceFieldName: fieldName,
        targetModelName: targetModel.name,
        targetFieldName: oppositeFieldName,
        ownerModelName: model.name,
        ownerFieldName: fieldName,
        parentFields: field.relation.sourceFields,
        targetFields: field.relation.targetFields,
        crossSource: field.relation.crossSource,
      },
    };
  }

  if (!oppositeFieldName) {
    throw new QueryPlannerError(
      "query_relation_owner_not_found",
      `The owner side for relation "${model.name}.${fieldName}" could not be resolved.`,
    );
  }

  const oppositeField = targetModel.fields[oppositeFieldName];
  if (
    !oppositeField ||
    oppositeField.kind !== "relation" ||
    !oppositeField.relation ||
    !oppositeField.relation.owner
  ) {
    throw new QueryPlannerError(
      "query_relation_owner_not_found",
      `The owner side for relation "${model.name}.${fieldName}" could not be resolved.`,
    );
  }

  assertJoinFieldsExist(
    model,
    oppositeField.relation.targetFields,
    model.name,
    fieldName,
  );
  assertJoinFieldsExist(
    targetModel,
    oppositeField.relation.sourceFields,
    targetModel.name,
    oppositeFieldName,
  );

  return {
    field,
    join: {
      strategy: "batch_eq",
      sourceModelName: model.name,
      sourceFieldName: fieldName,
      targetModelName: targetModel.name,
      targetFieldName: oppositeFieldName,
      ownerModelName: targetModel.name,
      ownerFieldName: oppositeFieldName,
      parentFields: oppositeField.relation.targetFields,
      targetFields: oppositeField.relation.sourceFields,
      crossSource: field.relation.crossSource,
    },
  };
}

function findOppositeRelationFieldName(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  field: NormalizedField,
  targetModel: NormalizedModel,
): string | undefined {
  const relationName = field.relation?.name;
  const candidates = Object.values(targetModel.fields).filter(
    (candidate) =>
      candidate.kind === "relation" &&
      candidate.relation !== undefined &&
      candidate.type === model.name &&
      (relationName ? candidate.relation.name === relationName : true),
  );

  if (candidates.length === 0) {
    return undefined;
  }

  if (candidates.length === 1) {
    return candidates[0].name;
  }

  if (relationName) {
    throw new QueryPlannerError(
      "query_relation_inverse_ambiguous",
      `Relation "${relationName}" between "${model.name}" and "${targetModel.name}" is ambiguous in the schema graph.`,
    );
  }

  throw new QueryPlannerError(
    "query_relation_inverse_ambiguous",
    `Inverse relation for "${model.name}.${field.name}" is ambiguous on model "${targetModel.name}".`,
  );
}

function assertJoinFieldsExist(
  model: NormalizedModel,
  fieldNames: string[],
  modelName: string,
  relationFieldName: string,
): void {
  for (const fieldName of fieldNames) {
    if (!model.fields[fieldName]) {
      throw new QueryPlannerError(
        "query_relation_join_field_not_found",
        `Join field "${modelName}.${fieldName}" for relation "${relationFieldName}" was not found.`,
      );
    }
  }
}

function getModel(schema: NormalizedSchemaGraph, modelName: string): NormalizedModel {
  const model = schema.models[modelName];

  if (!model) {
    throw new QueryPlannerError(
      "query_model_not_found",
      `Model "${modelName}" was not found in the schema graph.`,
    );
  }

  return model;
}

function getScalarFieldNames(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
): string[] {
  return getModelFieldNames(model).flatMap((fieldName) =>
    expandFieldScalarPaths(schema, model.fields[fieldName], [fieldName]),
  );
}

function getModelFieldNames(model: NormalizedModel): string[] {
  return Object.keys(model.fields);
}

function orderFieldNames(model: NormalizedModel, fieldNames: string[]): string[] {
  const fieldNameSet = new Set(fieldNames);
  return getModelFieldNames(model).filter((fieldName) => fieldNameSet.has(fieldName));
}

function resolveOrderBy(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  orderBy: unknown,
): unknown {
  const normalized = normalizeOrderByForFields(
    schema,
    model.fields,
    model.name,
    orderBy,
    [],
  );

  if (normalized.length === 0) {
    return undefined;
  }

  return Array.isArray(orderBy) ? normalized : normalized[0];
}

function buildDeterministicRootOrderBy(
  model: NormalizedModel,
  orderBy: unknown,
): unknown {
  const instructions = normalizeOrderByInstructions(orderBy);
  if (instructions.some((instruction) => instruction.field === model.idFieldName)) {
    return orderBy;
  }

  if (Array.isArray(orderBy)) {
    return [...orderBy, { [model.idFieldName]: "asc" }];
  }

  if (isPlainObject(orderBy)) {
    return [orderBy, { [model.idFieldName]: "asc" }];
  }

  return orderBy;
}

function resolveDistinctForNode(
  model: NormalizedModel,
  input: BuildNodeInput,
): string[] | undefined {
  const distinct = input.args?.distinct;
  if (distinct === undefined) {
    return undefined;
  }

  if (input.relation) {
    throw new QueryPlannerError(
      "query_distinct_root_only",
      `Nested relation "${input.relation.parentModelName}.${input.relation.fieldName}" tidak mendukung arg "distinct".`,
    );
  }

  if (input.rootAction !== "findMany" && input.rootAction !== "findFirst") {
    throw new QueryPlannerError(
      "query_distinct_unsupported",
      `Arg "distinct" hanya didukung pada root findMany/findFirst model "${model.name}".`,
    );
  }

  return resolveDistinctFields(model, distinct);
}

function resolveDistinctFields(
  model: NormalizedModel,
  distinct: unknown,
): string[] | undefined {
  const values =
    typeof distinct === "string"
      ? [distinct]
      : Array.isArray(distinct)
        ? distinct
        : null;

  if (values === null || values.some((value) => typeof value !== "string")) {
    throw new QueryPlannerError(
      "query_distinct_invalid",
      `Arg "distinct" pada model "${model.name}" harus berupa string field name atau array string field name.`,
    );
  }

  const normalized: string[] = [];
  const seen = new Set<string>();

  for (const fieldName of values) {
    if (seen.has(fieldName)) {
      continue;
    }

    const field = model.fields[fieldName];
    if (!field) {
      throw new QueryPlannerError(
        "query_distinct_field_not_found",
        `Field "${model.name}.${fieldName}" was not found while resolving distinct.`,
      );
    }

    if (
      (field.kind !== "scalar" && field.kind !== "enum") ||
      field.arity === "list" ||
      field.type === "Json" ||
      field.type === "Bytes"
    ) {
      throw new QueryPlannerError(
        "query_distinct_field_invalid",
        `Field "${model.name}.${fieldName}" tidak valid untuk distinct pada V1; hanya field scalar/enum root non-list selain Json/Bytes yang didukung.`,
      );
    }

    seen.add(fieldName);
    normalized.push(fieldName);
  }

  return normalized.length > 0 ? normalized : undefined;
}

function normalizeOrderByForFields(
  schema: NormalizedSchemaGraph,
  fields: Record<string, NormalizedField>,
  ownerName: string,
  orderBy: unknown,
  prefix: string[],
): Array<Record<string, "asc" | "desc">> {
  if (Array.isArray(orderBy)) {
    return orderBy.flatMap((entry) =>
      normalizeOrderByForFields(schema, fields, ownerName, entry, prefix),
    );
  }

  if (!isPlainObject(orderBy)) {
    return [];
  }

  const flattened: Record<string, "asc" | "desc"> = {};

  for (const [fieldName, value] of Object.entries(orderBy)) {
    const field = fields[fieldName];

    if (!field) {
      throw new QueryPlannerError(
        "query_order_by_field_not_found",
        `Field "${ownerName}.${fieldName}" was not found while resolving orderBy.`,
      );
    }

    if (field.kind === "relation") {
      throw new QueryPlannerError(
        "query_order_by_relation_invalid",
        `Relation field "${ownerName}.${fieldName}" cannot be used in orderBy at V1.`,
      );
    }

    if (field.kind === "type") {
      if (!isPlainObject(value)) {
        throw new QueryPlannerError(
          "query_order_by_embedded_invalid",
          `Embedded field "${ownerName}.${fieldName}" must use a nested orderBy object.`,
        );
      }

      const embeddedType = getType(schema, field.type);
      const nested = normalizeOrderByForFields(
        schema,
        embeddedType.fields,
        `${ownerName}.${fieldName}`,
        value,
        [...prefix, fieldName],
      );

      for (const entry of nested) {
        Object.assign(flattened, entry);
      }

      continue;
    }

    if (value !== "asc" && value !== "desc") {
      throw new QueryPlannerError(
        "query_order_by_direction_invalid",
        `Field "${ownerName}.${fieldName}" must use "asc" or "desc" in orderBy.`,
      );
    }

    flattened[[...prefix, fieldName].join(".")] = value;
  }

  return Object.keys(flattened).length > 0 ? [flattened] : [];
}

function inferQueryCapabilityRequirements(input: {
  where?: Record<string, unknown> | undefined;
  requiresOrderingPushdown: boolean;
  relation?: RelationBuilderContext | undefined;
  requiresPaginationPushdown: boolean;
}): QueryCapabilityRequirements {
  const whereRequirements = collectWhereCapabilityRequirements(input.where);

  return {
    equalityFilters: whereRequirements.needsEquality,
    inFilters: input.relation !== undefined || whereRequirements.needsIn,
    comparisonFilters: whereRequirements.needsComparison,
    ordering: input.requiresOrderingPushdown,
    pagination: input.requiresPaginationPushdown,
  };
}

function collectWhereCapabilityRequirements(where: Record<string, unknown> | undefined): {
  needsEquality: boolean;
  needsIn: boolean;
  needsComparison: boolean;
} {
  const requirements = {
    needsEquality: false,
    needsIn: false,
    needsComparison: false,
  };

  if (!where) {
    return requirements;
  }

  for (const expected of Object.values(where)) {
    collectWhereValueCapabilityRequirements(expected, requirements);
  }

  return requirements;
}

function collectWhereValueCapabilityRequirements(
  expected: unknown,
  requirements: {
    needsEquality: boolean;
    needsIn: boolean;
    needsComparison: boolean;
  },
): void {
  if (isEmbeddedListSomeFilter(expected)) {
    for (const nestedExpected of Object.values(expected.some)) {
      collectWhereValueCapabilityRequirements(nestedExpected, requirements);
    }
    return;
  }

  if (!isPlainObject(expected)) {
    requirements.needsEquality = true;
    return;
  }

  if ("eq" in expected) {
    requirements.needsEquality = true;
  }

  if ("in" in expected) {
    requirements.needsIn = true;
  }

  if ("gt" in expected || "gte" in expected || "lt" in expected || "lte" in expected) {
    requirements.needsComparison = true;
  }
}

function hasOrderByInstructions(orderBy: unknown): boolean {
  return normalizeOrderByInstructions(orderBy).length > 0;
}

function hasDistinctFields(distinct: string[] | undefined): boolean {
  return (distinct?.length ?? 0) > 0;
}

function collectOrderByFieldPaths(orderBy: unknown): string[] {
  if (Array.isArray(orderBy)) {
    return orderBy.flatMap((entry) => collectOrderByFieldPaths(entry));
  }

  if (!isPlainObject(orderBy)) {
    return [];
  }

  return Object.entries(orderBy).flatMap(([fieldName, value]) => {
    if (value === "asc" || value === "desc") {
      return [fieldName];
    }

    if (isPlainObject(value)) {
      return collectOrderByFieldPaths(value);
    }

    return [];
  });
}

function hasEmbeddedListOrderByPaths(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  orderBy: unknown,
): boolean {
  return collectOrderByFieldPaths(orderBy).some((fieldPath) =>
    orderByPathTraversesEmbeddedList(schema, model, fieldPath),
  );
}

function orderByPathTraversesEmbeddedList(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  fieldPath: string,
): boolean {
  const segments = fieldPath.split(".");
  let currentFields = model.fields;

  for (const segment of segments) {
    const field = currentFields[segment];

    if (!field || field.kind !== "type") {
      return false;
    }

    if (field.arity === "list") {
      return true;
    }

    currentFields = getType(schema, field.type).fields;
  }

  return false;
}

function normalizeOrderByInstructions(
  orderBy: unknown,
): QueryOrderInstruction[] {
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

function getRootFetchStep(steps: QueryPlanStep[]): RootFetchStep {
  const rootFetchStep = steps.find((step): step is RootFetchStep => step.kind === "root_fetch");

  if (!rootFetchStep) {
    throw new QueryPlannerError(
      "query_model_not_found",
      "Root fetch step was not created for the planned query.",
    );
  }

  return rootFetchStep;
}

function resolveSelectedEmbeddedScalarFields(
  schema: NormalizedSchemaGraph,
  typeName: string,
  selectedValue: QuerySelectionValue,
  path: string[],
  ownerPath: string,
): string[] {
  if (typeof selectedValue === "boolean") {
    return expandEmbeddedTypeScalarPaths(schema, typeName, path);
  }

  if (!isPlainObject(selectedValue)) {
    throw new QueryPlannerError(
      "query_embedded_selection_invalid",
      `Embedded field "${ownerPath}" only accepts a boolean or a nested select object.`,
    );
  }

  const type = getType(schema, typeName);
  const scalarFields: string[] = [];

  for (const fieldName of getTypeFieldNames(type)) {
    const nestedSelectedValue = selectedValue[fieldName];
    if (!nestedSelectedValue) {
      continue;
    }

    const field = type.fields[fieldName];

    if (field.kind === "type") {
      scalarFields.push(
        ...resolveSelectedEmbeddedScalarFields(
          schema,
          field.type,
          nestedSelectedValue,
          [...path, fieldName],
          `${ownerPath}.${fieldName}`,
        ),
      );
      continue;
    }

    if (isPlainObject(nestedSelectedValue)) {
      throw new QueryPlannerError(
        "query_select_object_on_scalar_field",
        `Field "${ownerPath}.${fieldName}" is a scalar field and does not accept nested args.`,
      );
    }

    scalarFields.push([...path, fieldName].join("."));
  }

  if (scalarFields.length === 0) {
    throw new QueryPlannerError("query_select_empty_embedded", `Embedded selection "${ownerPath}" must select at least one field.`);
  }
  return scalarFields;
}

function validateEmbeddedSelectionKeys(
  schema: NormalizedSchemaGraph,
  typeName: string,
  selection: QuerySelection,
  ownerPath: string,
): void {
  const type = getType(schema, typeName);

  for (const [fieldName, selectedValue] of Object.entries(selection)) {
    const field = type.fields[fieldName];

    if (!field) {
      throw new QueryPlannerError(
        "query_selection_field_not_found",
        `Field "${ownerPath}.${fieldName}" was not found on embedded type "${type.name}".`,
      );
    }

    if (field.kind !== "type") {
      if (isPlainObject(selectedValue)) {
        throw new QueryPlannerError(
          "query_select_object_on_scalar_field",
          `Field "${ownerPath}.${fieldName}" is a scalar field and does not accept nested args.`,
        );
      }
      continue;
    }

    if (typeof selectedValue === "boolean") {
      continue;
    }

    if (!isPlainObject(selectedValue)) {
      throw new QueryPlannerError(
        "query_embedded_selection_invalid",
        `Embedded field "${ownerPath}.${fieldName}" only accepts a boolean or a nested select object.`,
      );
    }

    validateEmbeddedSelectionKeys(
      schema,
      field.type,
      selectedValue,
      `${ownerPath}.${fieldName}`,
    );
  }
}

function normalizeEmbeddedWhere(
  schema: NormalizedSchemaGraph,
  ownerName: string,
  typeName: string,
  prefix: string[],
  where: Record<string, unknown>,
): Record<string, unknown> {
  const type = getType(schema, typeName);
  const scalarWhere: Record<string, unknown> = {};

  for (const [fieldName, value] of Object.entries(where)) {
    const field = type.fields[fieldName];

    if (!field) {
      throw new QueryPlannerError(
        "query_where_field_not_found",
        `Field "${ownerName}.${[...prefix, fieldName].join(".")}" was not found.`,
      );
    }

    if (field.kind === "type") {
      if (!isPlainObject(value)) {
        throw new QueryPlannerError(
          "query_where_embedded_invalid",
          `Embedded field "${ownerName}.${[...prefix, fieldName].join(".")}" must be filtered with an object of nested fields.`,
        );
      }

      if (field.arity === "list") {
        scalarWhere[[...prefix, fieldName].join(".")] = {
          some: normalizeEmbeddedWhere(
            schema,
            ownerName,
            field.type,
            [],
            value,
          ),
        };
      } else {
        Object.assign(
          scalarWhere,
          normalizeEmbeddedWhere(
            schema,
            ownerName,
            field.type,
            [...prefix, fieldName],
            value,
          ),
        );
      }
      continue;
    }

    scalarWhere[[...prefix, fieldName].join(".")] = value;
  }

  return scalarWhere;
}

function expandFieldScalarPaths(
  schema: NormalizedSchemaGraph,
  field: NormalizedField | undefined,
  path: string[],
): string[] {
  if (!field || field.kind === "relation") {
    return [];
  }

  if (field.kind !== "type") {
    return [path.join(".")];
  }

  return expandEmbeddedTypeScalarPaths(schema, field.type, path);
}

function expandEmbeddedTypeScalarPaths(
  schema: NormalizedSchemaGraph,
  typeName: string,
  path: string[],
): string[] {
  const type = getType(schema, typeName);
  return getTypeFieldNames(type).flatMap((fieldName) =>
    expandFieldScalarPaths(schema, type.fields[fieldName], [...path, fieldName]),
  );
}

function getType(schema: NormalizedSchemaGraph, typeName: string) {
  const type = schema.types[typeName];

  if (!type) {
    throw new QueryPlannerError(
      "query_model_not_found",
      `Embedded type "${typeName}" was not found in the schema graph.`,
    );
  }

  return type;
}

function getTypeFieldNames(type: { fields: Record<string, NormalizedField> }): string[] {
  return Object.keys(type.fields);
}

function getTopLevelFieldName(fieldPath: string): string {
  const separatorIndex = fieldPath.indexOf(".");
  return separatorIndex === -1 ? fieldPath : fieldPath.slice(0, separatorIndex);
}

function nextNodeId(state: QueryPlanBuilderState): string {
  state.nodeCounter += 1;
  return `node_${state.nodeCounter}`;
}

function nextStepId(
  state: QueryPlanBuilderState,
  prefix: QueryPlanStep["kind"],
): string {
  state.stepCounter += 1;
  return `${prefix}_${state.stepCounter}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEmbeddedListSomeFilter(
  value: unknown,
): value is { some: Record<string, unknown> } {
  return isPlainObject(value) && "some" in value && isPlainObject(value.some);
}
