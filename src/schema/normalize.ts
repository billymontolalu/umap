import type {
  ArgumentNode,
  AttributeNode,
  DatasourceBlockNode,
  EnumBlockNode,
  ExpressionNode,
  FieldNode,
  ModelAttributeNode,
  ModelBlockNode,
  SchemaAst,
  TypeBlockNode,
} from "./ast.ts";
import type { SchemaDiagnostic } from "./validate.ts";
import { validateSchema } from "./validate.ts";

const SCALAR_TYPES = new Set([
  "String",
  "Int",
  "BigInt",
  "Float",
  "Decimal",
  "Boolean",
  "DateTime",
  "Json",
  "Bytes",
]);

const SQL_PROVIDERS = new Set([
  "postgresql",
  "mysql",
  "sqlite",
  "sqlserver",
  "cockroachdb",
  "libsql",
]);

export type NormalizedProviderKind = "sql" | "mongodb" | "neo4j" | "unknown";

export type NormalizedValue =
  | string
  | number
  | boolean
  | NormalizedIdentifierValue
  | NormalizedFunctionCallValue
  | NormalizedArrayValue;

export interface NormalizedIdentifierValue {
  kind: "identifier";
  value: string;
}

export interface NormalizedFunctionCallValue {
  kind: "function_call";
  callee: string;
  args: NormalizedArgument[];
}

export interface NormalizedArrayValue {
  kind: "array";
  items: NormalizedValue[];
}

export interface NormalizedNamedArgument {
  kind: "named_argument";
  name: string;
  value: NormalizedValue;
}

export interface NormalizedPositionalArgument {
  kind: "argument";
  value: NormalizedValue;
}

export type NormalizedArgument =
  | NormalizedNamedArgument
  | NormalizedPositionalArgument;

export interface NormalizedDatasource {
  name: string;
  provider: string;
  providerKind: NormalizedProviderKind;
  config: Record<string, NormalizedValue>;
}

export interface NormalizedEnum {
  name: string;
  values: string[];
}

export interface NormalizedSource {
  datasourceName: string;
  provider: string;
  providerKind: NormalizedProviderKind;
  kind: "table" | "collection" | "node" | "path";
  path?: { start: string; via: string[]; bind: string; target: string; identity: string };
  name: string;
  schema?: string;
}

export interface NormalizedRelation {
  name?: string;
  targetModel: string;
  owner: boolean;
  sourceFields: string[];
  targetFields: string[];
  crossSource: boolean;
}

export interface NormalizedField {
  name: string;
  kind: "scalar" | "enum" | "type" | "relation";
  type: string;
  arity: "required" | "optional" | "list";
  mappedName?: string;
  defaultValue?: NormalizedValue;
  isId: boolean;
  isUnique: boolean;
  isIndexed: boolean;
  isUpdatedAt: boolean;
  relation?: NormalizedRelation;
}

export interface NormalizedType {
  name: string;
  fields: Record<string, NormalizedField>;
}

export interface NormalizedIndex {
  fields: string[];
  unique: boolean;
}

export interface NormalizedModel {
  name: string;
  idFieldName: string;
  source: NormalizedSource;
  fields: Record<string, NormalizedField>;
  indexes: NormalizedIndex[];
}

export interface NormalizedSchemaGraph {
  datasources: Record<string, NormalizedDatasource>;
  enums: Record<string, NormalizedEnum>;
  types: Record<string, NormalizedType>;
  models: Record<string, NormalizedModel>;
  typeOrder: string[];
  modelOrder: string[];
}

export type SchemaNormalizationResult =
  | {
      ok: true;
      diagnostics: SchemaDiagnostic[];
      schema: NormalizedSchemaGraph;
    }
  | {
      ok: false;
      diagnostics: SchemaDiagnostic[];
    };

export type SchemaNormalizationErrorCode =
  | "schema_normalize_missing_source_attribute"
  | "schema_normalize_invalid_source_attribute"
  | "schema_normalize_incomplete_source_attribute"
  | "schema_normalize_model_source_metadata_missing"
  | "schema_normalize_relation_source_metadata_missing";

export class SchemaNormalizationError extends Error {
  readonly code: SchemaNormalizationErrorCode;

  constructor(code: SchemaNormalizationErrorCode, message: string) {
    super(message);
    this.name = "SchemaNormalizationError";
    this.code = code;
  }
}

export function normalizeSchema(ast: SchemaAst): SchemaNormalizationResult {
  const validation = validateSchema(ast);
  if (!validation.ok) {
    return {
      ok: false,
      diagnostics: validation.diagnostics,
    };
  }

  const datasourceBlocks = ast.blocks.filter(
    (block): block is DatasourceBlockNode => block.kind === "datasource",
  );
  const enumBlocks = ast.blocks.filter(
    (block): block is EnumBlockNode => block.kind === "enum",
  );
  const typeBlocks = ast.blocks.filter(
    (block): block is TypeBlockNode => block.kind === "type",
  );
  const modelBlocks = ast.blocks.filter(
    (block): block is ModelBlockNode => block.kind === "model",
  );

  const datasources = Object.fromEntries(
    datasourceBlocks.map((block) => [block.name, normalizeDatasource(block)]),
  );
  const enums = Object.fromEntries(
    enumBlocks.map((block) => [
      block.name,
      {
        name: block.name,
        values: block.members.map((member) => member.name),
      } satisfies NormalizedEnum,
    ]),
  );
  const typeNames = new Set(typeBlocks.map((block) => block.name));
  const enumNames = new Set(enumBlocks.map((block) => block.name));
  const types = Object.fromEntries(
    typeBlocks.map((block) => [
      block.name,
      normalizeType(block, enumNames, typeNames),
    ]),
  );

  const sourceByModelName = new Map<string, NormalizedSource>();
  for (const model of modelBlocks) {
    sourceByModelName.set(model.name, normalizeSource(model, datasources));
  }

  const models = Object.fromEntries(
    modelBlocks.map((model) => [
      model.name,
      normalizeModel(model, sourceByModelName, enumBlocks, typeBlocks),
    ]),
  );

  return {
    ok: true,
    diagnostics: validation.diagnostics,
    schema: {
      datasources,
      enums,
      types,
      models,
      typeOrder: typeBlocks.map((typeBlock) => typeBlock.name),
      modelOrder: modelBlocks.map((model) => model.name),
    },
  };
}

function normalizeDatasource(block: DatasourceBlockNode): NormalizedDatasource {
  const config = Object.fromEntries(
    block.entries.map((entry) => [entry.name, normalizeExpression(entry.value)]),
  );
  const providerValue = config.provider;
  const provider =
    typeof providerValue === "string" ? providerValue : String(providerValue);

  return {
    name: block.name,
    provider,
    providerKind: classifyProvider(provider),
    config,
  };
}

function normalizeSource(
  model: ModelBlockNode,
  datasources: Record<string, NormalizedDatasource>,
): NormalizedSource {
  const sourceAttribute = model.items.find(
    (item): item is ModelAttributeNode =>
      item.kind === "model_attribute" && item.name === "source",
  );

  if (!sourceAttribute) {
    throw new SchemaNormalizationError(
      "schema_normalize_missing_source_attribute",
      `Model "${model.name}" tidak memiliki @@source yang tervalidasi.`,
    );
  }

  const positionalArgs = sourceAttribute.args.filter(
    (arg): arg is Extract<ArgumentNode, { kind: "argument" }> => arg.kind === "argument",
  );
  const namedArgs = sourceAttribute.args.filter(
    (arg): arg is Extract<ArgumentNode, { kind: "named_argument" }> =>
      arg.kind === "named_argument",
  );

  const datasourceName = positionalArgs[0]?.value;
  if (!datasourceName || datasourceName.kind !== "identifier") {
    throw new SchemaNormalizationError(
      "schema_normalize_invalid_source_attribute",
      `Model "${model.name}" memiliki @@source yang tidak valid.`,
    );
  }

  const kind = getNamedStringArgument(namedArgs, "kind");
  const name = getNamedStringArgument(namedArgs, "name");
  const schema = getNamedStringArgument(namedArgs, "schema");
  const datasource = datasources[datasourceName.value];
  const normalizedKind = kind as NormalizedSource["kind"] | undefined;

  if (!datasource || !normalizedKind || !name) {
    throw new SchemaNormalizationError(
      "schema_normalize_incomplete_source_attribute",
      `Model "${model.name}" memiliki @@source yang tidak lengkap.`,
    );
  }

  if (normalizedKind === "path") {
    const id = model.items.find(item => item.kind === "field" && item.attributes.some(a => a.name === "id"));
    if (!id || id.kind !== "field") throw new Error("Validated path identity missing");
    return { datasourceName: datasourceName.value, provider: datasource.provider, providerKind: datasource.providerKind,
      kind: normalizedKind, name, path: {
        start: getNamedStringArgument(namedArgs, "start")!, via: getNamedStringArgument(namedArgs, "via")!.split("/"),
        bind: getNamedStringArgument(namedArgs, "bind")!, target: getNamedStringArgument(namedArgs, "target")!, identity: id.name,
      } };
  }
  if (schema) {
    return {
      datasourceName: datasourceName.value,
      provider: datasource.provider,
      providerKind: datasource.providerKind,
      kind: normalizedKind,
      name,
      schema,
    };
  }

  return {
    datasourceName: datasourceName.value,
    provider: datasource.provider,
    providerKind: datasource.providerKind,
    kind: normalizedKind,
    name,
  };
}

function normalizeModel(
  model: ModelBlockNode,
  sourceByModelName: Map<string, NormalizedSource>,
  enumBlocks: EnumBlockNode[],
  typeBlocks: TypeBlockNode[],
): NormalizedModel {
  const source = sourceByModelName.get(model.name);
  if (!source) {
    throw new SchemaNormalizationError(
      "schema_normalize_model_source_metadata_missing",
      `Source metadata untuk model "${model.name}" tidak ditemukan.`,
    );
  }

  const fieldNodes = model.items.filter(
    (item): item is FieldNode => item.kind === "field",
  );
  const indexes = normalizeIndexes(model);
  const uniqueFieldNames = new Set<string>();
  const indexedFieldNames = new Set<string>();
  let idFieldName = "";

  for (const field of fieldNodes) {
    if (hasFieldAttribute(field, "id")) {
      idFieldName = field.name;
      uniqueFieldNames.add(field.name);
    }

    if (hasFieldAttribute(field, "unique")) {
      uniqueFieldNames.add(field.name);
    }
  }

  for (const index of indexes) {
    if (index.fields.length === 1) {
      indexedFieldNames.add(index.fields[0]);
    }

    if (index.unique && index.fields.length === 1) {
      uniqueFieldNames.add(index.fields[0]);
    }
  }

  const enumNames = new Set(enumBlocks.map((enumBlock) => enumBlock.name));
  const typeNames = new Set(typeBlocks.map((typeBlock) => typeBlock.name));
  const fields = Object.fromEntries(
    fieldNodes.map((field) => {
      const relationAttribute = findFieldAttribute(field, "relation");
      const relation = relationAttribute
        ? normalizeRelation(model, field, relationAttribute, sourceByModelName)
        : undefined;
      const mappedName = getStringArgument(findFieldAttribute(field, "map"));
      const defaultValue = getFirstArgumentValue(findFieldAttribute(field, "default"));
      const fieldKind = relation
        ? "relation"
        : enumNames.has(field.fieldType.name)
          ? "enum"
          : typeNames.has(field.fieldType.name)
            ? "type"
            : SCALAR_TYPES.has(field.fieldType.name)
              ? "scalar"
              : "relation";

      const baseField: NormalizedField = {
        name: field.name,
        kind: fieldKind,
        type: field.fieldType.name,
        arity: field.fieldType.arity,
        isId: hasFieldAttribute(field, "id"),
        isUnique: uniqueFieldNames.has(field.name),
        isIndexed: indexedFieldNames.has(field.name) || uniqueFieldNames.has(field.name),
        isUpdatedAt: hasFieldAttribute(field, "updatedAt"),
      };

      if (mappedName) {
        baseField.mappedName = mappedName;
      }

      if (defaultValue) {
        baseField.defaultValue = normalizeExpression(defaultValue);
      }

      if (relation) {
        baseField.relation = relation;
      }

      return [field.name, baseField];
    }),
  );

  return {
    name: model.name,
    idFieldName,
    source,
    fields,
    indexes,
  };
}

function normalizeType(
  typeBlock: TypeBlockNode,
  enumNames: Set<string>,
  typeNames: Set<string>,
): NormalizedType {
  const fields = Object.fromEntries(
    typeBlock.fields.map((field) => {
      const mappedName = getStringArgument(findFieldAttribute(field, "map"));
      const fieldKind = enumNames.has(field.fieldType.name)
        ? "enum"
        : typeNames.has(field.fieldType.name)
          ? "type"
          : "scalar";
      const normalizedField: NormalizedField = {
        name: field.name,
        kind: fieldKind,
        type: field.fieldType.name,
        arity: field.fieldType.arity,
        isId: false,
        isUnique: false,
        isIndexed: false,
        isUpdatedAt: false,
      };

      if (mappedName) {
        normalizedField.mappedName = mappedName;
      }

      return [field.name, normalizedField];
    }),
  );

  return {
    name: typeBlock.name,
    fields,
  };
}

function normalizeIndexes(model: ModelBlockNode): NormalizedIndex[] {
  const indexes: NormalizedIndex[] = [];

  for (const item of model.items) {
    if (item.kind !== "model_attribute") {
      continue;
    }

    if (item.name !== "index" && item.name !== "unique") {
      continue;
    }

    const positionalArgs = item.args.filter(
      (arg): arg is Extract<ArgumentNode, { kind: "argument" }> => arg.kind === "argument",
    );
    const fieldList = positionalArgs[0]?.value;

    if (!fieldList || fieldList.kind !== "array") {
      continue;
    }

    const fields = fieldList.items
      .filter(
        (entry): entry is Extract<ExpressionNode, { kind: "identifier" }> =>
          entry.kind === "identifier",
      )
      .map((entry) => entry.value);

    indexes.push({
      fields,
      unique: item.name === "unique",
    });
  }

  return indexes;
}

function normalizeRelation(
  model: ModelBlockNode,
  field: FieldNode,
  attribute: AttributeNode,
  sourceByModelName: Map<string, NormalizedSource>,
): NormalizedRelation {
  const targetModelSource = sourceByModelName.get(field.fieldType.name);
  const currentSource = sourceByModelName.get(model.name);

  if (!targetModelSource || !currentSource) {
    throw new SchemaNormalizationError(
      "schema_normalize_relation_source_metadata_missing",
      `Source relation metadata untuk "${model.name}.${field.name}" tidak ditemukan.`,
    );
  }

  const positionalArgs = attribute.args.filter(
    (arg): arg is Extract<ArgumentNode, { kind: "argument" }> => arg.kind === "argument",
  );
  const namedArgs = attribute.args.filter(
    (arg): arg is Extract<ArgumentNode, { kind: "named_argument" }> =>
      arg.kind === "named_argument",
  );
  const relationName =
    positionalArgs[0]?.value.kind === "string" ? positionalArgs[0].value.value : undefined;
  const sourceFields = getNamedIdentifierArray(namedArgs, "fields");
  const targetFields = getNamedIdentifierArray(namedArgs, "references");

  if (relationName) {
    return {
      name: relationName,
      targetModel: field.fieldType.name,
      owner: sourceFields.length > 0 && targetFields.length > 0,
      sourceFields,
      targetFields,
      crossSource: currentSource.datasourceName !== targetModelSource.datasourceName,
    };
  }

  return {
    targetModel: field.fieldType.name,
    owner: sourceFields.length > 0 && targetFields.length > 0,
    sourceFields,
    targetFields,
    crossSource: currentSource.datasourceName !== targetModelSource.datasourceName,
  };
}

function getNamedIdentifierArray(
  namedArgs: Array<Extract<ArgumentNode, { kind: "named_argument" }>>,
  name: string,
): string[] {
  const arg = namedArgs.find((namedArg) => namedArg.name === name);
  if (!arg || arg.value.kind !== "array") {
    return [];
  }

  return arg.value.items
    .filter(
      (item): item is Extract<ExpressionNode, { kind: "identifier" }> =>
        item.kind === "identifier",
    )
    .map((item) => item.value);
}

function getNamedStringArgument(
  namedArgs: Array<Extract<ArgumentNode, { kind: "named_argument" }>>,
  name: string,
): string | undefined {
  const arg = namedArgs.find((namedArg) => namedArg.name === name);
  return arg?.value.kind === "string" ? arg.value.value : undefined;
}

function getFirstArgumentValue(attribute?: AttributeNode): ExpressionNode | undefined {
  const arg = attribute?.args.find((entry): entry is Extract<ArgumentNode, { kind: "argument" }> =>
    entry.kind === "argument",
  );
  return arg?.value;
}

function getStringArgument(attribute?: AttributeNode): string | undefined {
  const value = getFirstArgumentValue(attribute);
  return value?.kind === "string" ? value.value : undefined;
}

function findFieldAttribute(field: FieldNode, name: string): AttributeNode | undefined {
  return field.attributes.find((attribute) => attribute.name === name);
}

function hasFieldAttribute(field: FieldNode, name: string): boolean {
  return findFieldAttribute(field, name) !== undefined;
}

function normalizeExpression(expression: ExpressionNode): NormalizedValue {
  switch (expression.kind) {
    case "string":
    case "number":
    case "boolean":
      return expression.value;
    case "identifier":
      return {
        kind: "identifier",
        value: expression.value,
      };
    case "function_call":
      return {
        kind: "function_call",
        callee: expression.callee,
        args: expression.args.map((arg) =>
          arg.kind === "named_argument"
            ? {
                kind: "named_argument",
                name: arg.name,
                value: normalizeExpression(arg.value),
              }
            : {
                kind: "argument",
                value: normalizeExpression(arg.value),
              },
        ),
      };
    case "array":
      return {
        kind: "array",
        items: expression.items.map((item) => normalizeExpression(item)),
      };
  }
}

function classifyProvider(provider: string): NormalizedProviderKind {
  if (SQL_PROVIDERS.has(provider)) {
    return "sql";
  }

  if (provider === "mongodb") {
    return "mongodb";
  }

  if (provider === "neo4j") {
    return "neo4j";
  }

  return "unknown";
}
