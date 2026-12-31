import type {
  BuildQueryPlanInput,
  QueryAction,
  QueryArgs,
  QuerySelection,
  QuerySelectionValue,
} from "../planner/query-plan.ts";
import type {
  NormalizedField,
  NormalizedModel,
  NormalizedSchemaGraph,
  NormalizedType,
} from "../schema/normalize.ts";

type ReferenceRuntimeScalarKind =
  | "string"
  | "number"
  | "bigint"
  | "boolean"
  | "date"
  | "uint8array"
  | "unknown";

export interface ReferenceScalarShape {
  kind: "scalar";
  nullable: boolean;
  scalarType: string;
  runtimeType: ReferenceRuntimeScalarKind;
  enumValues?: string[] | undefined;
}

export interface ReferenceObjectShape {
  kind: "object";
  nullable: boolean;
  name?: string | undefined;
  fields: Record<string, ReferenceShape>;
}

export interface ReferenceArrayShape {
  kind: "array";
  element: ReferenceShape;
}

export type ReferenceShape =
  | ReferenceScalarShape
  | ReferenceObjectShape
  | ReferenceArrayShape;

export interface ReferenceConformanceIssue {
  path: string;
  expected: string;
  actual: string;
  message: string;
}

export interface ReferenceConformanceResult {
  ok: boolean;
  issues: ReferenceConformanceIssue[];
}

export class ReferenceShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReferenceShapeError";
  }
}

export function buildReferenceResultShape(
  schema: NormalizedSchemaGraph,
  input: BuildQueryPlanInput,
): ReferenceShape {
  const model = schema.models[input.modelName];

  if (!model) {
    throw new ReferenceShapeError(
      `Model "${input.modelName}" was not found in the schema graph.`,
    );
  }

  const itemShape = buildModelObjectShape(schema, model, input.args);

  switch (input.action) {
    case "findMany":
      return {
        kind: "array",
        element: itemShape,
      };
    case "findFirst":
    case "findUnique":
      return makeNullable(itemShape);
    case "page":
      return {
        kind: "object",
        nullable: false,
        name: `${model.name}PageResult`,
        fields: {
          items: {
            kind: "array",
            element: itemShape,
          },
          nextCursor: {
            kind: "scalar",
            nullable: true,
            scalarType: "String",
            runtimeType: "string",
          },
        },
      };
    default:
      return assertNever(input.action);
  }
}

export function validateValueAgainstReferenceShape(
  value: unknown,
  shape: ReferenceShape,
): ReferenceConformanceResult {
  const issues: ReferenceConformanceIssue[] = [];
  validateAtPath(value, shape, "$", issues);

  return {
    ok: issues.length === 0,
    issues,
  };
}

export function renderReferenceShapeTypeScript(shape: ReferenceShape): string {
  switch (shape.kind) {
    case "array":
      return `Array<${renderReferenceShapeTypeScript(shape.element)}>`;
    case "object": {
      const fields = Object.entries(shape.fields)
        .map(
          ([fieldName, fieldShape]) =>
            `${fieldName}: ${renderReferenceShapeTypeScript(fieldShape)}`,
        )
        .join("; ");
      const base = `{ ${fields} }`;
      return shape.nullable ? `${base} | null` : base;
    }
    case "scalar": {
      const base = renderScalarTypeScript(shape);
      return shape.nullable ? `${base} | null` : base;
    }
    default:
      return assertNever(shape);
  }
}

function buildModelObjectShape(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  args?: QueryArgs | undefined,
): ReferenceObjectShape {
  if (args?.select && args.include) {
    throw new ReferenceShapeError(
      `Model "${model.name}" cannot use select and include at the same time.`,
    );
  }

  if (args?.select) {
    return {
      kind: "object",
      nullable: false,
      name: model.name,
      fields: buildModelSelectedFields(schema, model, args.select),
    };
  }

  const fields: Record<string, ReferenceShape> = {};

  for (const fieldName of Object.keys(model.fields)) {
    const field = model.fields[fieldName]!;

    if (field.kind === "relation") {
      continue;
    }

    fields[fieldName] = buildDefaultFieldShape(schema, field, `${model.name}.${fieldName}`);
  }

  if (args?.include) {
    for (const [fieldName, selectedValue] of Object.entries(args.include)) {
      if (!selectedValue) {
        continue;
      }

      const field = model.fields[fieldName];
      if (!field) {
        throw new ReferenceShapeError(
          `Field "${model.name}.${fieldName}" was not found on model "${model.name}".`,
        );
      }

      if (field.kind !== "relation") {
        throw new ReferenceShapeError(
          `Field "${model.name}.${fieldName}" is not a relation and cannot be used inside include.`,
        );
      }

      fields[fieldName] = buildRelationShape(schema, field, selectedValue, `${model.name}.${fieldName}`);
    }
  }

  return {
    kind: "object",
    nullable: false,
    name: model.name,
    fields,
  };
}

function buildModelSelectedFields(
  schema: NormalizedSchemaGraph,
  model: NormalizedModel,
  selection: QuerySelection,
): Record<string, ReferenceShape> {
  const fields: Record<string, ReferenceShape> = {};
  validateModelSelectionKeys(model, selection);

  for (const fieldName of Object.keys(model.fields)) {
    const selectedValue = selection[fieldName];
    if (!selectedValue) {
      continue;
    }

    const field = model.fields[fieldName]!;
    fields[fieldName] = buildSelectedFieldShape(
      schema,
      field,
      selectedValue,
      `${model.name}.${fieldName}`,
    );
  }

  return fields;
}

function buildSelectedFieldShape(
  schema: NormalizedSchemaGraph,
  field: NormalizedField,
  selectedValue: QuerySelectionValue,
  ownerPath: string,
): ReferenceShape {
  if (field.kind === "relation") {
    return buildRelationShape(schema, field, selectedValue, ownerPath);
  }

  if (field.kind === "type") {
    return applyFieldArity(
      field,
      buildTypeObjectShape(schema, field.type, selectedValue, ownerPath),
    );
  }

  if (isPlainObject(selectedValue)) {
    throw new ReferenceShapeError(
      `Field "${ownerPath}" is a scalar field and does not accept nested args.`,
    );
  }

  return applyFieldArity(field, buildLeafShape(schema, field));
}

function buildDefaultFieldShape(
  schema: NormalizedSchemaGraph,
  field: NormalizedField,
  ownerPath: string,
): ReferenceShape {
  if (field.kind === "type") {
    return applyFieldArity(
      field,
      buildTypeObjectShape(schema, field.type, true, ownerPath),
    );
  }

  return applyFieldArity(field, buildLeafShape(schema, field));
}

function buildRelationShape(
  schema: NormalizedSchemaGraph,
  field: NormalizedField,
  selectedValue: QuerySelectionValue,
  ownerPath: string,
): ReferenceShape {
  if (field.kind !== "relation") {
    throw new ReferenceShapeError(
      `Field "${ownerPath}" is not a relation field.`,
    );
  }

  const targetModel = schema.models[field.type];
  if (!targetModel) {
    throw new ReferenceShapeError(
      `Target model "${field.type}" for relation "${ownerPath}" was not found.`,
    );
  }

  const nestedArgs = normalizeRelationArgs(ownerPath, selectedValue);
  return applyFieldArity(field, buildModelObjectShape(schema, targetModel, nestedArgs));
}

function buildTypeObjectShape(
  schema: NormalizedSchemaGraph,
  typeName: string,
  selectedValue: QuerySelectionValue,
  ownerPath: string,
): ReferenceObjectShape {
  const typeDef = schema.types[typeName];

  if (!typeDef) {
    throw new ReferenceShapeError(
      `Embedded type "${typeName}" for "${ownerPath}" was not found.`,
    );
  }

  if (typeof selectedValue === "boolean") {
    return {
      kind: "object",
      nullable: false,
      name: typeName,
      fields: buildDefaultTypeFields(schema, typeDef, ownerPath),
    };
  }

  if (!isPlainObject(selectedValue)) {
    throw new ReferenceShapeError(
      `Embedded field "${ownerPath}" only accepts a boolean or a nested select object.`,
    );
  }

  validateTypeSelectionKeys(typeDef, selectedValue, ownerPath);

  const fields: Record<string, ReferenceShape> = {};

  for (const fieldName of Object.keys(typeDef.fields)) {
    const nestedSelectedValue = selectedValue[fieldName];
    if (!nestedSelectedValue) {
      continue;
    }

    const field = typeDef.fields[fieldName]!;
    const fieldPath = `${ownerPath}.${fieldName}`;

    if (field.kind === "type") {
      fields[fieldName] = applyFieldArity(
        field,
        buildTypeObjectShape(schema, field.type, nestedSelectedValue, fieldPath),
      );
      continue;
    }

    if (isPlainObject(nestedSelectedValue)) {
      throw new ReferenceShapeError(
        `Field "${fieldPath}" is a scalar field and does not accept nested args.`,
      );
    }

    fields[fieldName] = applyFieldArity(field, buildLeafShape(schema, field));
  }

  return {
    kind: "object",
    nullable: false,
    name: typeName,
    fields,
  };
}

function buildDefaultTypeFields(
  schema: NormalizedSchemaGraph,
  typeDef: NormalizedType,
  ownerPath: string,
): Record<string, ReferenceShape> {
  const fields: Record<string, ReferenceShape> = {};

  for (const fieldName of Object.keys(typeDef.fields)) {
    const field = typeDef.fields[fieldName]!;
    const fieldPath = `${ownerPath}.${fieldName}`;

    if (field.kind === "type") {
      fields[fieldName] = applyFieldArity(
        field,
        buildTypeObjectShape(schema, field.type, true, fieldPath),
      );
      continue;
    }

    fields[fieldName] = applyFieldArity(field, buildLeafShape(schema, field));
  }

  return fields;
}

function buildLeafShape(
  schema: NormalizedSchemaGraph,
  field: NormalizedField,
): ReferenceScalarShape {
  if (field.kind === "enum") {
    const enumDef = schema.enums[field.type];

    return {
      kind: "scalar",
      nullable: false,
      scalarType: field.type,
      runtimeType: "string",
      enumValues: enumDef?.values,
    };
  }

  return {
    kind: "scalar",
    nullable: false,
    scalarType: field.type,
    runtimeType: mapFieldRuntimeType(field.type),
  };
}

function applyFieldArity(
  field: NormalizedField,
  shape: Exclude<ReferenceShape, ReferenceArrayShape>,
): ReferenceShape {
  const normalized = stripNullable(shape);

  if (field.arity === "list") {
    return {
      kind: "array",
      element: normalized,
    };
  }

  if (field.arity === "optional") {
    return makeNullable(normalized);
  }

  return normalized;
}

function stripNullable<T extends Exclude<ReferenceShape, ReferenceArrayShape>>(shape: T): T {
  if (shape.kind === "scalar") {
    return {
      ...shape,
      nullable: false,
    } as T;
  }

  return {
    ...shape,
    nullable: false,
  } as T;
}

function makeNullable<T extends Exclude<ReferenceShape, ReferenceArrayShape>>(shape: T): T {
  if (shape.kind === "scalar") {
    return {
      ...shape,
      nullable: true,
    } as T;
  }

  return {
    ...shape,
    nullable: true,
  } as T;
}

function normalizeRelationArgs(
  ownerPath: string,
  selectedValue: QuerySelectionValue,
): QueryArgs | undefined {
  if (typeof selectedValue === "boolean") {
    return undefined;
  }

  if (!isPlainObject(selectedValue)) {
    throw new ReferenceShapeError(
      `Relation field "${ownerPath}" only accepts a boolean or a nested query args object.`,
    );
  }

  return selectedValue;
}

function validateModelSelectionKeys(
  model: NormalizedModel,
  selection: QuerySelection,
): void {
  for (const fieldName of Object.keys(selection)) {
    if (model.fields[fieldName]) {
      continue;
    }

    throw new ReferenceShapeError(
      `Field "${model.name}.${fieldName}" was not found on model "${model.name}".`,
    );
  }
}

function validateTypeSelectionKeys(
  typeDef: NormalizedType,
  selection: QuerySelection,
  ownerPath: string,
): void {
  for (const fieldName of Object.keys(selection)) {
    if (typeDef.fields[fieldName]) {
      continue;
    }

    throw new ReferenceShapeError(
      `Field "${ownerPath}.${fieldName}" was not found on embedded type "${typeDef.name}".`,
    );
  }
}

function validateAtPath(
  value: unknown,
  shape: ReferenceShape,
  path: string,
  issues: ReferenceConformanceIssue[],
): void {
  switch (shape.kind) {
    case "array":
      if (!Array.isArray(value)) {
        issues.push({
          path,
          expected: describeReferenceShape(shape),
          actual: describeValue(value),
          message: `Expected "${path}" to be an array.`,
        });
        return;
      }

      value.forEach((entry, index) => {
        validateAtPath(entry, shape.element, `${path}[${index}]`, issues);
      });
      return;
    case "object":
      if (value === null) {
        if (shape.nullable) {
          return;
        }

        issues.push({
          path,
          expected: describeReferenceShape(shape),
          actual: "null",
          message: `Expected "${path}" to be a non-null object.`,
        });
        return;
      }

      if (!isRecordValue(value)) {
        issues.push({
          path,
          expected: describeReferenceShape(shape),
          actual: describeValue(value),
          message: `Expected "${path}" to be an object.`,
        });
        return;
      }

      for (const [fieldName, fieldShape] of Object.entries(shape.fields)) {
        if (!(fieldName in value)) {
          issues.push({
            path: `${path}.${fieldName}`,
            expected: describeReferenceShape(fieldShape),
            actual: "missing",
            message: `Expected field "${path}.${fieldName}" to be present.`,
          });
          continue;
        }

        validateAtPath(value[fieldName], fieldShape, `${path}.${fieldName}`, issues);
      }
      return;
    case "scalar":
      validateScalarAtPath(value, shape, path, issues);
      return;
    default:
      assertNever(shape);
  }
}

function validateScalarAtPath(
  value: unknown,
  shape: ReferenceScalarShape,
  path: string,
  issues: ReferenceConformanceIssue[],
): void {
  if (value === null) {
    if (shape.nullable) {
      return;
    }

    issues.push({
      path,
      expected: describeReferenceShape(shape),
      actual: "null",
      message: `Expected "${path}" to be a non-null ${shape.runtimeType}.`,
    });
    return;
  }

  if (value === undefined) {
    issues.push({
      path,
      expected: describeReferenceShape(shape),
      actual: "undefined",
      message: `Expected "${path}" to be present and defined.`,
    });
    return;
  }

  if (shape.runtimeType === "unknown") {
    return;
  }

  if (
    shape.runtimeType === "string" &&
    typeof value === "string" &&
    (!shape.enumValues || shape.enumValues.includes(value))
  ) {
    return;
  }

  if (shape.runtimeType === "number" && typeof value === "number") {
    return;
  }

  if (shape.runtimeType === "bigint" && typeof value === "bigint") {
    return;
  }

  if (shape.runtimeType === "boolean" && typeof value === "boolean") {
    return;
  }

  if (shape.runtimeType === "date" && value instanceof Date) {
    return;
  }

  if (shape.runtimeType === "uint8array" && value instanceof Uint8Array) {
    return;
  }

  issues.push({
    path,
    expected: describeReferenceShape(shape),
    actual: describeValue(value),
    message:
      shape.enumValues && typeof value === "string" && !shape.enumValues.includes(value)
        ? `Expected "${path}" to be one of ${shape.enumValues.join(", ")}.`
        : `Expected "${path}" to match runtime type "${shape.runtimeType}".`,
  });
}

function renderScalarTypeScript(shape: ReferenceScalarShape): string {
  if (shape.enumValues && shape.enumValues.length > 0) {
    return shape.enumValues.map((value) => JSON.stringify(value)).join(" | ");
  }

  switch (shape.runtimeType) {
    case "string":
      return "string";
    case "number":
      return "number";
    case "bigint":
      return "bigint";
    case "boolean":
      return "boolean";
    case "date":
      return "Date";
    case "uint8array":
      return "Uint8Array";
    case "unknown":
      return "unknown";
    default:
      return assertNever(shape.runtimeType);
  }
}

function describeReferenceShape(shape: ReferenceShape): string {
  switch (shape.kind) {
    case "array":
      return `array<${describeReferenceShape(shape.element)}>`;
    case "object":
      return shape.nullable ? "object | null" : "object";
    case "scalar": {
      const base =
        shape.enumValues && shape.enumValues.length > 0
          ? `enum(${shape.enumValues.join(", ")})`
          : shape.runtimeType;
      return shape.nullable ? `${base} | null` : base;
    }
    default:
      return assertNever(shape);
  }
}

function describeValue(value: unknown): string {
  if (value === null) {
    return "null";
  }

  if (value === undefined) {
    return "undefined";
  }

  if (Array.isArray(value)) {
    return "array";
  }

  if (value instanceof Date) {
    return "Date";
  }

  if (value instanceof Uint8Array) {
    return "Uint8Array";
  }

  return typeof value;
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    !(value instanceof Uint8Array)
  );
}

function mapFieldRuntimeType(fieldType: string): ReferenceRuntimeScalarKind {
  switch (fieldType) {
    case "String":
    case "Decimal":
      return "string";
    case "Int":
    case "Float":
      return "number";
    case "BigInt":
      return "bigint";
    case "Boolean":
      return "boolean";
    case "DateTime":
      return "date";
    case "Bytes":
      return "uint8array";
    case "Json":
    default:
      return "unknown";
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNever(value: never): never {
  throw new ReferenceShapeError(`Unexpected reference-shape branch: ${String(value)}.`);
}
