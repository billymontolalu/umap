import type {
  NormalizedField,
  NormalizedModel,
  NormalizedSchemaGraph,
  NormalizedSource,
} from "../schema/normalize.ts";
import type { QuerySelection } from "./query-plan.ts";

export type WriteAction = "create" | "update" | "delete";

export interface MutationArgs {
  where?: Record<string, unknown>;
  data?: Record<string, unknown>;
  select?: QuerySelection;
  include?: QuerySelection;
}

export interface BuildWritePlanInput {
  modelName: string;
  action: WriteAction;
  args?: MutationArgs | undefined;
}

export type WriteSelectionMode = "default" | "select";

export interface WriteCapabilityRequirements {
  createOne: boolean;
  updateOne: boolean;
  deleteOne: boolean;
  rootSelectionAfterWrite: boolean;
  embeddedWrites: boolean;
  listReplacementWrites: boolean;
}

export interface RootWriteStep {
  kind: "root_write";
  id: string;
  dependsOn: [];
  modelName: string;
  source: NormalizedSource;
  action: WriteAction;
  selectionMode: WriteSelectionMode;
  requestedScalarFields: string[];
  projection: string[];
  where?: Record<string, unknown> | undefined;
  data?: Record<string, unknown> | undefined;
  requiredCapabilities: WriteCapabilityRequirements;
}

export type WritePlanStep = RootWriteStep;

export interface WritePlan {
  modelName: string;
  action: WriteAction;
  selectionMode: WriteSelectionMode;
  source: NormalizedSource;
  requestedScalarFields: string[];
  projection: string[];
  steps: [RootWriteStep];
  completionStepId: string;
}

export type WritePlannerErrorCode =
  | "write_model_not_found"
  | "write_where_required"
  | "write_where_multiple_fields_unsupported"
  | "write_where_field_not_found"
  | "write_where_relation_unsupported"
  | "write_where_field_not_unique"
  | "write_where_value_invalid"
  | "write_data_required"
  | "write_data_invalid"
  | "write_data_field_not_found"
  | "write_data_relation_unsupported"
  | "write_data_updated_at_unsupported"
  | "write_data_null_invalid"
  | "write_data_missing_required_field"
  | "write_selection_include_unsupported"
  | "write_selection_field_not_found"
  | "write_selection_relation_unsupported"
  | "write_selection_scalar_nested_invalid"
  | "write_selection_embedded_invalid";

export class WritePlannerError extends Error {
  readonly code: WritePlannerErrorCode;

  constructor(code: WritePlannerErrorCode, message: string) {
    super(message);
    this.name = "WritePlannerError";
    this.code = code;
  }
}

export function buildWritePlan(
  schema: NormalizedSchemaGraph,
  input: BuildWritePlanInput,
): WritePlan {
  const model = schema.models[input.modelName];

  if (!model) {
    throw new WritePlannerError(
      "write_model_not_found",
      `Model "${input.modelName}" was not found in the schema graph.`,
    );
  }

  const selection = resolveMutationSelection(
    schema,
    model,
    input.args?.select,
    input.args?.include,
  );
  const data =
    input.action === "create" || input.action === "update"
      ? resolveMutationData(schema, model, input.action, input.args?.data)
      : undefined;
  const where =
    input.action === "update" || input.action === "delete"
      ? validateUniqueWhere(model, input.action, input.args?.where)
      : undefined;

  if (input.action === "delete" && input.args?.data !== undefined) {
    throw new WritePlannerError(
      "write_data_invalid",
      `Mutation "${model.name}.${input.action}" does not accept a data payload.`,
    );
  }

  const step: RootWriteStep = {
    kind: "root_write",
    id: "root_write_1",
    dependsOn: [],
    modelName: model.name,
    source: model.source,
    action: input.action,
    selectionMode: selection.mode,
    requestedScalarFields: selection.requestedScalarFields,
    projection: selection.projection,
    where,
    data,
    requiredCapabilities: inferWriteCapabilityRequirements(model, input.action, data, selection.projection),
  };

  return {
    modelName: model.name,
    action: input.action,
    selectionMode: selection.mode,
    source: model.source,
    requestedScalarFields: selection.requestedScalarFields,
    projection: selection.projection,
    steps: [step],
    completionStepId: step.id,
  };
}

function resolveMutationSelection(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  select: QuerySelection | undefined,
  include: QuerySelection | undefined,
): {
  mode: WriteSelectionMode;
  requestedScalarFields: string[];
  projection: string[];
} {
  if (include !== undefined) {
    throw new WritePlannerError(
      "write_selection_include_unsupported",
      `Mutation pada model "${model.name}" tidak menerima include relation pada V1.`,
    );
  }

  if (select === undefined) {
    const requestedScalarFields = getDefaultSelectedScalarPaths(schema, model);
    return {
      mode: "default",
      requestedScalarFields,
      projection: orderTopLevelFieldNames(model, requestedScalarFields),
    };
  }

  if (!isPlainObject(select)) {
    throw new WritePlannerError(
      "write_selection_embedded_invalid",
      `Select pada mutasi "${model.name}" wajib berupa object.`,
    );
  }

  const requestedScalarFields = resolveSelectedScalarFields(schema, model, select);

  return {
    mode: "select",
    requestedScalarFields,
    projection: orderTopLevelFieldNames(model, requestedScalarFields),
  };
}

function resolveMutationData(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  action: "create" | "update",
  data: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!isPlainObject(data)) {
    throw new WritePlannerError(
      "write_data_required",
      `Mutation "${model.name}.${action}" wajib menerima data object.`,
    );
  }

  const normalized: Record<string, unknown> = {};

  for (const [fieldName, value] of Object.entries(data)) {
    if (value === undefined) {
      continue;
    }

    const field = model.fields[fieldName];

    if (!field) {
      throw new WritePlannerError(
        "write_data_field_not_found",
        `Field "${model.name}.${fieldName}" was not found on model "${model.name}".`,
      );
    }

    if (field.kind === "relation") {
      throw new WritePlannerError(
        "write_data_relation_unsupported",
        `Field relation "${model.name}.${fieldName}" tidak didukung pada data mutasi V1.`,
      );
    }

    if (field.isUpdatedAt) {
      throw new WritePlannerError(
        "write_data_updated_at_unsupported",
        `Field "${model.name}.${fieldName}" memakai @updatedAt dan tidak menjadi input publik mutasi.`,
      );
    }

    normalized[fieldName] = normalizeWriteValue(
      schema,
      field,
      value,
      `${model.name}.${fieldName}`,
    );
  }

  if (action === "create") {
    for (const field of Object.values(model.fields)) {
      if (field.kind === "relation" || field.isUpdatedAt) {
        continue;
      }

      if (
        field.arity !== "optional" &&
        field.defaultValue === undefined &&
        !(field.name in normalized)
      ) {
        throw new WritePlannerError(
          "write_data_missing_required_field",
          `Field "${model.name}.${field.name}" wajib diisi pada create karena required, tidak punya @default(...), dan bukan @updatedAt.`,
        );
      }
    }
  }

  return normalized;
}

function validateUniqueWhere(
  model: NormalizedModel,
  action: "update" | "delete",
  where: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!where || Object.keys(where).length === 0) {
    throw new WritePlannerError(
      "write_where_required",
      `${action} pada model "${model.name}" wajib memakai tepat satu field unique tunggal di where.`,
    );
  }

  const entries = Object.entries(where);
  if (entries.length !== 1) {
    throw new WritePlannerError(
      "write_where_multiple_fields_unsupported",
      `${action} pada model "${model.name}" hanya menerima satu field unique tunggal di where pada V1.`,
    );
  }

  const [fieldName, value] = entries[0];
  const field = model.fields[fieldName];

  if (!field) {
    throw new WritePlannerError(
      "write_where_field_not_found",
      `Field "${model.name}.${fieldName}" was not found on model "${model.name}".`,
    );
  }

  if (field.kind === "relation") {
    throw new WritePlannerError(
      "write_where_relation_unsupported",
      `${action} pada model "${model.name}" tidak menerima relation field "${fieldName}" di where.`,
    );
  }

  if (field.kind === "type" || !field.isUnique) {
    throw new WritePlannerError(
      "write_where_field_not_unique",
      `Field "${model.name}.${fieldName}" bukan field unique tunggal yang valid untuk ${action} di V1.`,
    );
  }

  if (isPlainObject(value)) {
    throw new WritePlannerError(
      "write_where_value_invalid",
      `${action} pada model "${model.name}" hanya menerima literal scalar pada where.${fieldName} di V1.`,
    );
  }

  return {
    [fieldName]: value,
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

    if (!field) {
      throw new WritePlannerError(
        "write_selection_field_not_found",
        `Field "${model.name}.${fieldName}" was not found on model "${model.name}".`,
      );
    }

    if (field.kind === "relation") {
      throw new WritePlannerError(
        "write_selection_relation_unsupported",
        `Field relation "${model.name}.${fieldName}" tidak didukung pada payload mutasi V1.`,
      );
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
      throw new WritePlannerError(
        "write_selection_scalar_nested_invalid",
        `Field "${model.name}.${fieldName}" adalah scalar field dan tidak menerima nested select pada payload mutasi.`,
      );
    }

    scalarFields.push(fieldName);
  }

  for (const fieldName of Object.keys(selection)) {
    const field = model.fields[fieldName];

    if (!field) {
      throw new WritePlannerError(
        "write_selection_field_not_found",
        `Field "${model.name}.${fieldName}" was not found on model "${model.name}".`,
      );
    }

    if (field.kind === "relation") {
      throw new WritePlannerError(
        "write_selection_relation_unsupported",
        `Field relation "${model.name}.${fieldName}" tidak didukung pada payload mutasi V1.`,
      );
    }
  }

  return scalarFields;
}

function resolveSelectedEmbeddedScalarFields(
  schema: NormalizedSchemaGraph,
  typeName: string,
  selectedValue: unknown,
  path: string[],
  ownerPath: string,
): string[] {
  if (typeof selectedValue === "boolean") {
    return expandEmbeddedTypeScalarPaths(schema, typeName, path);
  }

  if (!isPlainObject(selectedValue)) {
    throw new WritePlannerError(
      "write_selection_embedded_invalid",
      `Embedded field "${ownerPath}" hanya menerima boolean atau nested select object.`,
    );
  }

  const type = getType(schema, typeName);
  const scalarFields: string[] = [];

  for (const fieldName of getTypeFieldNames(type.fields)) {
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
      throw new WritePlannerError(
        "write_selection_scalar_nested_invalid",
        `Field "${ownerPath}.${fieldName}" adalah scalar field dan tidak menerima nested select pada payload mutasi.`,
      );
    }

    scalarFields.push([...path, fieldName].join("."));
  }

  for (const fieldName of Object.keys(selectedValue)) {
    if (!(fieldName in type.fields)) {
      throw new WritePlannerError(
        "write_selection_field_not_found",
        `Field "${ownerPath}.${fieldName}" was not found on embedded type "${type.name}".`,
      );
    }
  }

  return scalarFields;
}

function getDefaultSelectedScalarPaths(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
): string[] {
  return getModelFieldNames(model).flatMap((fieldName) =>
    expandFieldScalarPaths(schema, model.fields[fieldName]),
  );
}

function expandFieldScalarPaths(
  schema: NormalizedSchemaGraph,
  field: NormalizedField,
  path: string[] = [field.name],
): string[] {
  if (field.kind === "relation") {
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
  return getTypeFieldNames(type.fields).flatMap((fieldName) =>
    expandFieldScalarPaths(schema, type.fields[fieldName], [...path, fieldName]),
  );
}

function orderTopLevelFieldNames(
  model: NormalizedModel,
  fieldPaths: string[],
): string[] {
  const requestedTopLevelFields = new Set(
    fieldPaths.map((fieldPath) => getTopLevelFieldName(fieldPath)),
  );

  return getModelFieldNames(model).filter((fieldName) =>
    requestedTopLevelFields.has(fieldName)
  );
}

function inferWriteCapabilityRequirements(
  model: NormalizedModel,
  action: WriteAction,
  data: Record<string, unknown> | undefined,
  projection: string[],
): WriteCapabilityRequirements {
  const usedDataFields = data
    ? Object.keys(data)
        .map((fieldName) => model.fields[fieldName])
        .filter((field): field is NormalizedField => field !== undefined)
    : [];

  const embeddedWrites = usedDataFields.some((field) => field.kind === "type");
  const listReplacementWrites = usedDataFields.some((field) => field.arity === "list");

  return {
    createOne: action === "create",
    updateOne: action === "update",
    deleteOne: action === "delete",
    rootSelectionAfterWrite: projection.length > 0,
    embeddedWrites,
    listReplacementWrites,
  };
}

function normalizeWriteValue(
  schema: NormalizedSchemaGraph,
  field: NormalizedField,
  value: unknown,
  ownerPath: string,
): unknown {
  if (field.arity === "list") {
    if (!Array.isArray(value)) {
      throw new WritePlannerError(
        "write_data_invalid",
        `Field "${ownerPath}" wajib menerima array pada mutasi V1.`,
      );
    }

    if (field.kind === "type") {
      return value.map((entry, index) =>
        normalizeEmbeddedWriteObject(schema, field.type, entry, `${ownerPath}[${index}]`)
      );
    }

    return value;
  }

  if (value === null) {
    if (field.arity !== "optional") {
      throw new WritePlannerError(
        "write_data_null_invalid",
        `Field "${ownerPath}" tidak nullable sehingga tidak bisa ditulis dengan null.`,
      );
    }

    return null;
  }

  if (field.kind !== "type") {
    return value;
  }

  return normalizeEmbeddedWriteObject(schema, field.type, value, ownerPath);
}

function normalizeEmbeddedWriteObject(
  schema: NormalizedSchemaGraph,
  typeName: string,
  value: unknown,
  ownerPath: string,
): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new WritePlannerError(
      "write_data_invalid",
      `Embedded field "${ownerPath}" wajib menerima object replacement penuh pada mutasi V1.`,
    );
  }

  const type = getType(schema, typeName);
  const normalized: Record<string, unknown> = {};

  for (const [fieldName, nestedValue] of Object.entries(value)) {
    if (nestedValue === undefined) {
      continue;
    }

    const field = type.fields[fieldName];

    if (!field) {
      throw new WritePlannerError(
        "write_data_field_not_found",
        `Field "${ownerPath}.${fieldName}" was not found on embedded type "${type.name}".`,
      );
    }

    normalized[fieldName] = normalizeWriteValue(
      schema,
      field,
      nestedValue,
      `${ownerPath}.${fieldName}`,
    );
  }

  for (const fieldName of getTypeFieldNames(type.fields)) {
    const field = type.fields[fieldName];
    if (field.arity !== "optional" && !(fieldName in normalized)) {
      throw new WritePlannerError(
        "write_data_missing_required_field",
        `Field "${ownerPath}.${fieldName}" wajib diisi karena embedded replacement pada mutasi V1 bersifat penuh.`,
      );
    }
  }

  return normalized;
}

function getType(
  schema: NormalizedSchemaGraph,
  typeName: string,
): { name: string; fields: Record<string, NormalizedField> } {
  const type = schema.types[typeName];

  if (!type) {
    throw new WritePlannerError(
      "write_model_not_found",
      `Embedded type "${typeName}" was not found in the schema graph.`,
    );
  }

  return type;
}

function getModelFieldNames(model: NormalizedModel): string[] {
  return Object.keys(model.fields).filter((fieldName) =>
    model.fields[fieldName]?.kind !== "relation"
  );
}

function getTypeFieldNames(fields: Record<string, NormalizedField>): string[] {
  return Object.keys(fields);
}

function getTopLevelFieldName(fieldPath: string): string {
  const separatorIndex = fieldPath.indexOf(".");
  return separatorIndex === -1 ? fieldPath : fieldPath.slice(0, separatorIndex);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
