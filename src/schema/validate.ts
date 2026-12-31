import type {
  AttributeNode,
  DatasourceBlockNode,
  EnumBlockNode,
  ExpressionNode,
  FieldNode,
  ModelAttributeNode,
  ModelBlockNode,
  SchemaAst,
  Span,
  TypeBlockNode,
} from "./ast.ts";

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

const SUPPORTED_FIELD_ATTRIBUTES = new Set([
  "id",
  "default",
  "unique",
  "map",
  "relation",
  "updatedAt",
]);

const SUPPORTED_TYPE_FIELD_ATTRIBUTES = new Set([
  "map",
]);

const SUPPORTED_MODEL_ATTRIBUTES = new Set([
  "map",
  "index",
  "unique",
  "source",
]);

const SUPPORTED_RELATION_NAMED_ARGS = new Set([
  "fields",
  "references",
  "onDelete",
  "onUpdate",
]);

const SUPPORTED_SOURCE_NAMED_ARGS = new Set([
  "start", "via", "bind", "target",
  "kind",
  "name",
  "schema",
]);

const SQL_PROVIDERS = new Set([
  "postgresql",
  "mysql",
  "sqlite",
  "sqlserver",
  "cockroachdb",
  "libsql",
]);

export type SchemaDiagnosticSeverity = "error" | "warning";

export interface SchemaDiagnostic {
  severity: SchemaDiagnosticSeverity;
  code: string;
  message: string;
  span: Span;
}

export interface SchemaValidationResult {
  ok: boolean;
  diagnostics: SchemaDiagnostic[];
}

type DatasourceProviderKind = "sql" | "mongodb" | "neo4j" | "unknown";
type FieldKind = "scalar" | "enum" | "type" | "model" | "unknown";

interface DatasourceInfo {
  node: DatasourceBlockNode;
  provider: string | undefined;
  providerKind: DatasourceProviderKind;
}

interface SourceAttributeInfo {
  start?: string; via?: string; bind?: string; target?: string;
  node: ModelAttributeNode;
  datasourceName: string | undefined;
  kind: string | undefined;
  name: string | undefined;
  schema: string | undefined;
}

interface RelationAttributeInfo {
  attribute: AttributeNode;
  relationName: string | undefined;
  fields: string[] | undefined;
  references: string[] | undefined;
  onDelete: ExpressionNode | undefined;
  onUpdate: ExpressionNode | undefined;
}

interface FieldInfo {
  node: FieldNode;
  kind: FieldKind;
  relation: RelationAttributeInfo | undefined;
}

interface TypeInfo {
  node: TypeBlockNode;
  fieldsByName: Map<string, FieldInfo>;
}

interface ModelInfo {
  node: ModelBlockNode;
  fieldsByName: Map<string, FieldInfo>;
  sourceAttribute: SourceAttributeInfo | undefined;
  idFieldNames: Set<string>;
  uniqueFieldNames: Set<string>;
  indexedFieldNames: Set<string>;
}

export function validateSchema(ast: SchemaAst): SchemaValidationResult {
  const diagnostics: SchemaDiagnostic[] = [];
  const datasourceMap = collectDatasources(ast, diagnostics);
  const enumMap = collectEnums(ast, diagnostics);
  const typeMap = collectTypes(ast, diagnostics);
  const modelMap = collectModels(ast, diagnostics);

  const typeInfos = analyzeTypes(ast, enumMap, typeMap, modelMap, diagnostics);
  validateTypeCycles(typeInfos, diagnostics);
  const modelInfos = analyzeModels(
    ast,
    datasourceMap,
    enumMap,
    typeMap,
    modelMap,
    diagnostics,
  );
  validateRelations(modelInfos, diagnostics);

  return {
    ok: !diagnostics.some((diagnostic) => diagnostic.severity === "error"),
    diagnostics,
  };
}

function collectDatasources(
  ast: SchemaAst,
  diagnostics: SchemaDiagnostic[],
): Map<string, DatasourceInfo> {
  const datasources = new Map<string, DatasourceInfo>();

  for (const block of ast.blocks) {
    if (block.kind !== "datasource") {
      continue;
    }

    if (datasources.has(block.name)) {
      pushDiagnostic(
        diagnostics,
        "error",
        "duplicate_datasource_name",
        `Datasource "${block.name}" sudah dideklarasikan lebih dari sekali.`,
        block.span,
      );
      continue;
    }

    const providerEntry = findAssignment(block, "provider");
    const urlEntry = findAssignment(block, "url");

    if (!providerEntry) {
      pushDiagnostic(
        diagnostics,
        "error",
        "datasource_missing_provider",
        `Datasource "${block.name}" wajib memiliki assignment "provider".`,
        block.span,
      );
    }

    if (!urlEntry) {
      pushDiagnostic(
        diagnostics,
        "error",
        "datasource_missing_url",
        `Datasource "${block.name}" wajib memiliki assignment "url".`,
        block.span,
      );
    }

    let provider: string | undefined;
    if (providerEntry) {
      if (providerEntry.value.kind !== "string") {
        pushDiagnostic(
          diagnostics,
          "error",
          "datasource_provider_must_be_string",
          `Datasource "${block.name}" harus memakai string literal pada "provider".`,
          providerEntry.value.span,
        );
      } else {
        provider = providerEntry.value.value;
      }
    }

    const providerKind = classifyProvider(provider);

    if (provider && providerKind === "unknown") {
      pushDiagnostic(
        diagnostics,
        "error",
        "unsupported_datasource_provider",
        `Provider datasource "${provider}" belum didukung di schema V1.`,
        providerEntry?.value.span ?? block.span,
      );
    }

    datasources.set(block.name, {
      node: block,
      provider,
      providerKind,
    });
  }

  return datasources;
}

function collectEnums(
  ast: SchemaAst,
  diagnostics: SchemaDiagnostic[],
): Map<string, EnumBlockNode> {
  const enums = new Map<string, EnumBlockNode>();

  for (const block of ast.blocks) {
    if (block.kind !== "enum") {
      continue;
    }

    if (enums.has(block.name)) {
      pushDiagnostic(
        diagnostics,
        "error",
        "duplicate_enum_name",
        `Enum "${block.name}" sudah dideklarasikan lebih dari sekali.`,
        block.span,
      );
      continue;
    }

    const memberNames = new Set<string>();
    for (const member of block.members) {
      if (memberNames.has(member.name)) {
        pushDiagnostic(
          diagnostics,
          "error",
          "duplicate_enum_member",
          `Enum "${block.name}" memiliki member "${member.name}" lebih dari sekali.`,
          member.span,
        );
      } else {
        memberNames.add(member.name);
      }

      if (member.attributes.length > 0) {
        pushDiagnostic(
          diagnostics,
          "error",
          "unsupported_enum_attribute",
          `Enum member "${block.name}.${member.name}" belum mendukung attribute di V1.`,
          member.attributes[0].span,
        );
      }
    }

    enums.set(block.name, block);
  }

  return enums;
}

function collectModels(
  ast: SchemaAst,
  diagnostics: SchemaDiagnostic[],
): Map<string, ModelBlockNode> {
  const models = new Map<string, ModelBlockNode>();

  for (const block of ast.blocks) {
    if (block.kind !== "model") {
      continue;
    }

    if (models.has(block.name)) {
      pushDiagnostic(
        diagnostics,
        "error",
        "duplicate_model_name",
        `Model "${block.name}" sudah dideklarasikan lebih dari sekali.`,
        block.span,
      );
      continue;
    }

    models.set(block.name, block);
  }

  return models;
}

function collectTypes(
  ast: SchemaAst,
  diagnostics: SchemaDiagnostic[],
): Map<string, TypeBlockNode> {
  const types = new Map<string, TypeBlockNode>();

  for (const block of ast.blocks) {
    if (block.kind !== "type") {
      continue;
    }

    if (types.has(block.name)) {
      pushDiagnostic(
        diagnostics,
        "error",
        "duplicate_type_name",
        `Type "${block.name}" sudah dideklarasikan lebih dari sekali.`,
        block.span,
      );
      continue;
    }

    types.set(block.name, block);
  }

  return types;
}

function analyzeTypes(
  ast: SchemaAst,
  enumMap: Map<string, EnumBlockNode>,
  typeMap: Map<string, TypeBlockNode>,
  modelMap: Map<string, ModelBlockNode>,
  diagnostics: SchemaDiagnostic[],
): Map<string, TypeInfo> {
  const infos = new Map<string, TypeInfo>();

  for (const block of ast.blocks) {
    if (block.kind !== "type") {
      continue;
    }

    const fieldsByName = new Map<string, FieldInfo>();

    for (const field of block.fields) {
      if (fieldsByName.has(field.name)) {
        pushDiagnostic(
          diagnostics,
          "error",
          "duplicate_type_field_name",
          `Type "${block.name}" memiliki field "${field.name}" lebih dari sekali.`,
          field.span,
        );
        continue;
      }

      validateTypeFieldAttributes(block, field, diagnostics);

      const fieldKind = classifyFieldType(
        field.fieldType.name,
        enumMap,
        typeMap,
        modelMap,
      );
      if (fieldKind === "unknown") {
        pushDiagnostic(
          diagnostics,
          "error",
          "unknown_type_field_type",
          `Field "${block.name}.${field.name}" pada type memakai type "${field.fieldType.name}" yang tidak dikenal.`,
          field.fieldType.span,
        );
      }

      if (fieldKind === "model") {
        pushDiagnostic(
          diagnostics,
          "error",
          "embedded_type_model_reference_unsupported",
          `Field "${block.name}.${field.name}" pada type tidak boleh menunjuk ke model. Embedded type V1 hanya boleh berisi scalar, enum, atau type lain.`,
          field.fieldType.span,
        );
      }

      fieldsByName.set(field.name, {
        node: field,
        kind: fieldKind,
        relation: undefined,
      });
    }

    infos.set(block.name, {
      node: block,
      fieldsByName,
    });
  }

  return infos;
}

function validateTypeCycles(
  typeInfos: Map<string, TypeInfo>,
  diagnostics: SchemaDiagnostic[],
): void {
  const visiting = new Set<string>();
  const visited = new Set<string>();

  for (const typeName of typeInfos.keys()) {
    visitTypeForCycle(typeName, typeInfos, visiting, visited, diagnostics);
  }
}

function visitTypeForCycle(
  typeName: string,
  typeInfos: Map<string, TypeInfo>,
  visiting: Set<string>,
  visited: Set<string>,
  diagnostics: SchemaDiagnostic[],
): void {
  if (visited.has(typeName)) {
    return;
  }

  if (visiting.has(typeName)) {
    const typeInfo = typeInfos.get(typeName);
    if (typeInfo) {
      pushDiagnostic(
        diagnostics,
        "error",
        "embedded_type_cycle_unsupported",
        `Type "${typeName}" membentuk siklus recursive yang belum didukung di V1 awal.`,
        typeInfo.node.span,
      );
    }
    return;
  }

  const typeInfo = typeInfos.get(typeName);
  if (!typeInfo) {
    return;
  }

  visiting.add(typeName);

  for (const fieldInfo of typeInfo.fieldsByName.values()) {
    if (fieldInfo.kind !== "type") {
      continue;
    }

    visitTypeForCycle(
      fieldInfo.node.fieldType.name,
      typeInfos,
      visiting,
      visited,
      diagnostics,
    );
  }

  visiting.delete(typeName);
  visited.add(typeName);
}

function analyzeModels(
  ast: SchemaAst,
  datasourceMap: Map<string, DatasourceInfo>,
  enumMap: Map<string, EnumBlockNode>,
  typeMap: Map<string, TypeBlockNode>,
  modelMap: Map<string, ModelBlockNode>,
  diagnostics: SchemaDiagnostic[],
): Map<string, ModelInfo> {
  const infos = new Map<string, ModelInfo>();

  for (const block of ast.blocks) {
    if (block.kind !== "model") {
      continue;
    }

    const fieldsByName = new Map<string, FieldInfo>();
    const idFieldNames = new Set<string>();
    const uniqueFieldNames = new Set<string>();
    const indexedFieldNames = new Set<string>();
    const modelLevelIdAttributes = block.items.filter(
      (item): item is ModelAttributeNode =>
        item.kind === "model_attribute" && item.name === "id",
    );
    const sourceAttributes = block.items.filter(
      (item): item is ModelAttributeNode =>
        item.kind === "model_attribute" && item.name === "source",
    );

    for (const item of block.items) {
      if (item.kind !== "field") {
        continue;
      }

      if (fieldsByName.has(item.name)) {
        pushDiagnostic(
          diagnostics,
          "error",
          "duplicate_field_name",
          `Model "${block.name}" memiliki field "${item.name}" lebih dari sekali.`,
          item.span,
        );
        continue;
      }

      const fieldKind = classifyFieldType(
        item.fieldType.name,
        enumMap,
        typeMap,
        modelMap,
      );
      validateFieldAttributes(block, item, fieldKind, diagnostics);
      if (fieldKind === "unknown") {
        pushDiagnostic(
          diagnostics,
          "error",
          "unknown_field_type",
          `Field "${block.name}.${item.name}" memakai type "${item.fieldType.name}" yang tidak dikenal.`,
          item.fieldType.span,
        );
      }

      const relation = parseRelationAttribute(block, item, diagnostics);
      if (relation && fieldKind !== "model") {
        pushDiagnostic(
          diagnostics,
          "error",
          "relation_attribute_on_non_model_field",
          `Field "${block.name}.${item.name}" hanya boleh memakai @relation bila type-nya menunjuk ke model lain.`,
          relation.attribute.span,
        );
      }

      if (fieldKind !== "type" && hasFieldAttribute(item, "id")) {
        idFieldNames.add(item.name);
        uniqueFieldNames.add(item.name);

        if (item.fieldType.arity !== "required") {
          pushDiagnostic(
            diagnostics,
            "error",
            "id_field_must_be_required",
            `Field id "${block.name}.${item.name}" harus bertipe required.`,
            item.span,
          );
        }
      }

      if (fieldKind !== "type" && hasFieldAttribute(item, "unique")) {
        uniqueFieldNames.add(item.name);
      }

      if (
        fieldKind !== "type" &&
        hasFieldAttribute(item, "updatedAt") &&
        item.fieldType.name !== "DateTime"
      ) {
        pushDiagnostic(
          diagnostics,
          "error",
          "updated_at_must_be_datetime",
          `Field "${block.name}.${item.name}" memakai @updatedAt tetapi type-nya bukan DateTime.`,
          item.span,
        );
      }

      fieldsByName.set(item.name, {
        node: item,
        kind: fieldKind,
        relation,
      });
    }

    if (idFieldNames.size === 0 && modelLevelIdAttributes.length === 0) {
      pushDiagnostic(
        diagnostics,
        "error",
        "model_missing_id",
        `Model "${block.name}" wajib memiliki tepat satu field @id di V1.`,
        block.span,
      );
    }

    if (idFieldNames.size > 1) {
      pushDiagnostic(
        diagnostics,
        "error",
        "model_multiple_id_fields",
        `Model "${block.name}" memiliki lebih dari satu field @id. Gunakan satu field @id saja di V1.`,
        block.span,
      );
    }

    let sourceAttribute: SourceAttributeInfo | undefined;
    if (sourceAttributes.length === 0) {
      pushDiagnostic(
        diagnostics,
        "error",
        "model_missing_source",
        `Model "${block.name}" wajib memiliki tepat satu @@source(...) di V1.`,
        block.span,
      );
    } else if (sourceAttributes.length > 1) {
      pushDiagnostic(
        diagnostics,
        "error",
        "model_multiple_source_attributes",
        `Model "${block.name}" memiliki lebih dari satu @@source(...).`,
        sourceAttributes[1].span,
      );
      sourceAttribute = parseSourceAttribute(block, sourceAttributes[0], datasourceMap, diagnostics);
    } else {
      sourceAttribute = parseSourceAttribute(block, sourceAttributes[0], datasourceMap, diagnostics);
    }

    for (const item of block.items) {
      if (item.kind !== "model_attribute") {
        continue;
      }

      if (item.name === "id") {
        pushDiagnostic(
          diagnostics,
          "error",
          "model_level_id_unsupported",
          `Model "${block.name}" memakai @@id(...), tetapi V1 hanya mendukung tepat satu field @id dan belum mendukung composite primary key.`,
          item.span,
        );
        continue;
      }

      if (!SUPPORTED_MODEL_ATTRIBUTES.has(item.name)) {
        pushDiagnostic(
          diagnostics,
          "error",
          "unsupported_model_attribute",
          `Model "${block.name}" memakai @@${item.name} yang belum didukung di schema V1.`,
          item.span,
        );
        continue;
      }

      if (item.name === "index") {
        const fieldNames = parseFieldListModelAttribute(block, item, diagnostics);
        if (fieldNames.length === 1) {
          indexedFieldNames.add(fieldNames[0]);
        } else if (fieldNames.length > 1) {
          pushDiagnostic(
            diagnostics,
            "warning",
            "composite_index_metadata_only",
            `@@index([${fieldNames.join(", ")}]) pada model "${block.name}" disimpan sebagai metadata saja di V1 dan belum dihitung sebagai index per-field tunggal.`,
            item.span,
          );
        }
      }

      if (item.name === "unique") {
        const fieldNames = parseFieldListModelAttribute(block, item, diagnostics);
        if (fieldNames.length === 1) {
          uniqueFieldNames.add(fieldNames[0]);
        } else if (fieldNames.length > 1) {
          pushDiagnostic(
            diagnostics,
            "warning",
            "composite_unique_metadata_only",
            `@@unique([${fieldNames.join(", ")}]) pada model "${block.name}" disimpan sebagai metadata saja di V1 dan belum dipakai sebagai input findUnique atau unique per-field tunggal.`,
            item.span,
          );
        }
      }

      if (item.name === "map") {
        const positionalArgs = item.args.filter((arg) => arg.kind === "argument");
        if (positionalArgs.length !== 1 || positionalArgs[0].value.kind !== "string") {
          pushDiagnostic(
            diagnostics,
            "error",
            "invalid_map_attribute",
            `Attribute @@map pada model "${block.name}" harus menerima satu string literal.`,
            item.span,
          );
        }
      }
    }

    validateProviderSpecificModelFeatures(
      block,
      fieldsByName,
      sourceAttribute,
      datasourceMap,
      diagnostics,
    );

    infos.set(block.name, {
      node: block,
      fieldsByName,
      sourceAttribute,
      idFieldNames,
      uniqueFieldNames,
      indexedFieldNames,
    });
  }

  return infos;
}

function validateFieldAttributes(
  model: ModelBlockNode,
  field: FieldNode,
  fieldKind: FieldKind,
  diagnostics: SchemaDiagnostic[],
): void {
  const seenAttributeNames = new Set<string>();
  const supportedAttributes =
    fieldKind === "type" ? SUPPORTED_TYPE_FIELD_ATTRIBUTES : SUPPORTED_FIELD_ATTRIBUTES;

  for (const attribute of field.attributes) {
    if (seenAttributeNames.has(attribute.name)) {
      pushDiagnostic(
        diagnostics,
        "error",
        "duplicate_field_attribute",
        `Field "${model.name}.${field.name}" memakai @${attribute.name} lebih dari sekali.`,
        attribute.span,
      );
      continue;
    }

    seenAttributeNames.add(attribute.name);

    if (!supportedAttributes.has(attribute.name)) {
      pushDiagnostic(
        diagnostics,
        "error",
        fieldKind === "type"
          ? "embedded_field_attribute_unsupported"
          : "unsupported_field_attribute",
        fieldKind === "type"
          ? `Field embedded "${model.name}.${field.name}" hanya mendukung @map di V1 awal.`
          : `Field "${model.name}.${field.name}" memakai @${attribute.name} yang belum didukung di schema V1.`,
        attribute.span,
      );
    }
  }
}

function validateTypeFieldAttributes(
  typeBlock: TypeBlockNode,
  field: FieldNode,
  diagnostics: SchemaDiagnostic[],
): void {
  const seenAttributeNames = new Set<string>();

  for (const attribute of field.attributes) {
    if (seenAttributeNames.has(attribute.name)) {
      pushDiagnostic(
        diagnostics,
        "error",
        "duplicate_type_field_attribute",
        `Field "${typeBlock.name}.${field.name}" pada type memakai @${attribute.name} lebih dari sekali.`,
        attribute.span,
      );
      continue;
    }

    seenAttributeNames.add(attribute.name);

    if (!SUPPORTED_TYPE_FIELD_ATTRIBUTES.has(attribute.name)) {
      pushDiagnostic(
        diagnostics,
        "error",
        "unsupported_type_field_attribute",
        `Field "${typeBlock.name}.${field.name}" pada type hanya mendukung @map di V1 awal.`,
        attribute.span,
      );
    }
  }
}

function validateProviderSpecificModelFeatures(
  model: ModelBlockNode,
  fieldsByName: Map<string, FieldInfo>,
  sourceAttribute: SourceAttributeInfo | undefined,
  datasourceMap: Map<string, DatasourceInfo>,
  diagnostics: SchemaDiagnostic[],
): void {
  const datasourceName = sourceAttribute?.datasourceName;
  if (!datasourceName) {
    return;
  }

  const datasource = datasourceMap.get(datasourceName);
  if (!datasource) {
    return;
  }

  for (const fieldInfo of fieldsByName.values()) {
    validateProviderSpecificField(model, fieldInfo, datasource, diagnostics);
  }
}

function validateProviderSpecificField(
  model: ModelBlockNode,
  fieldInfo: FieldInfo,
  datasource: DatasourceInfo,
  diagnostics: SchemaDiagnostic[],
): void {
  if (datasource.providerKind !== "mongodb" && fieldInfo.kind === "type") {
    pushDiagnostic(
      diagnostics,
      "error",
      "embedded_type_provider_unsupported",
      `Field embedded "${model.name}.${fieldInfo.node.name}" hanya didukung pada datasource MongoDB di V1 awal.`,
      fieldInfo.node.fieldType.span,
    );
  }

  if (
    datasource.providerKind === "sql" &&
    (fieldInfo.kind === "scalar" || fieldInfo.kind === "enum") &&
    fieldInfo.node.fieldType.arity === "list"
  ) {
    pushDiagnostic(
      diagnostics,
      "error",
      "sql_scalar_list_unsupported",
      `Field "${model.name}.${fieldInfo.node.name}" memakai scalar/enum list, tetapi datasource SQL "${datasource.node.name}" belum mendukung scalar list di V1.`,
      fieldInfo.node.fieldType.span,
    );
  }

  if (
    datasource.providerKind === "neo4j" &&
    fieldInfo.kind === "scalar" &&
    fieldInfo.node.fieldType.name === "Json"
  ) {
    pushDiagnostic(
      diagnostics,
      "error",
      "neo4j_json_unsupported",
      `Field "${model.name}.${fieldInfo.node.name}" memakai type Json, tetapi datasource Neo4j "${datasource.node.name}" belum mendukung Json property di V1.`,
      fieldInfo.node.fieldType.span,
    );
  }
}

function parseSourceAttribute(
  model: ModelBlockNode,
  attribute: ModelAttributeNode,
  datasourceMap: Map<string, DatasourceInfo>,
  diagnostics: SchemaDiagnostic[],
): SourceAttributeInfo {
  const positionalArgs = attribute.args.filter((arg) => arg.kind === "argument");
  const namedArgs = attribute.args.filter((arg) => arg.kind === "named_argument");
  const info: SourceAttributeInfo = {
    node: attribute,
    datasourceName: undefined,
    kind: undefined,
    name: undefined,
    schema: undefined,
  };

  if (positionalArgs.length !== 1) {
    pushDiagnostic(
      diagnostics,
      "error",
      "source_positional_argument_invalid",
      `@@source pada model "${model.name}" harus memiliki tepat satu positional argument untuk nama datasource.`,
      attribute.span,
    );
  } else if (positionalArgs[0].value.kind !== "identifier") {
    pushDiagnostic(
      diagnostics,
      "error",
      "source_datasource_must_be_identifier",
      `Positional argument pertama @@source pada model "${model.name}" harus berupa identifier datasource.`,
      positionalArgs[0].span,
    );
  } else {
    info.datasourceName = positionalArgs[0].value.value;
  }

  const seenNamedArgs = new Set<string>();
  for (const namedArg of namedArgs) {
    if (seenNamedArgs.has(namedArg.name)) {
      pushDiagnostic(
        diagnostics,
        "error",
        "duplicate_source_named_argument",
        `@@source pada model "${model.name}" mengulang named argument "${namedArg.name}".`,
        namedArg.span,
      );
      continue;
    }

    seenNamedArgs.add(namedArg.name);

    if (!SUPPORTED_SOURCE_NAMED_ARGS.has(namedArg.name)) {
      pushDiagnostic(
        diagnostics,
        "error",
        "unsupported_source_named_argument",
        `@@source pada model "${model.name}" tidak mengenali named argument "${namedArg.name}".`,
        namedArg.span,
      );
      continue;
    }

    if (namedArg.value.kind !== "string") {
      pushDiagnostic(
        diagnostics,
        "error",
        "source_named_argument_must_be_string",
        `Named argument "${namedArg.name}" pada @@source model "${model.name}" harus berupa string literal.`,
        namedArg.value.span,
      );
      continue;
    }

    switch (namedArg.name) {
      case "start": case "via": case "bind": case "target":
        info[namedArg.name] = namedArg.value.value;
        break;
      case "kind":
        info.kind = namedArg.value.value;
        break;
      case "name":
        info.name = namedArg.value.value;
        break;
      case "schema":
        info.schema = namedArg.value.value;
        break;
    }
  }

  if (!info.kind) {
    pushDiagnostic(
      diagnostics,
      "error",
      "source_missing_kind",
      `@@source pada model "${model.name}" wajib memiliki named argument "kind".`,
      attribute.span,
    );
  }

  if (!info.name) {
    pushDiagnostic(
      diagnostics,
      "error",
      "source_missing_name",
      `@@source pada model "${model.name}" wajib memiliki named argument "name".`,
      attribute.span,
    );
  }

  if (!info.datasourceName) {
    return info;
  }

  const datasource = datasourceMap.get(info.datasourceName);
  if (!datasource) {
    pushDiagnostic(
      diagnostics,
      "error",
      "source_datasource_not_found",
      `@@source pada model "${model.name}" menunjuk datasource "${info.datasourceName}" yang tidak ada.`,
      attribute.span,
    );
    return info;
  }

  if (!info.kind) {
    return info;
  }

  if (datasource.providerKind === "sql" && info.kind !== "table") {
    pushDiagnostic(
      diagnostics,
      "error",
      "source_provider_kind_mismatch",
      `Datasource SQL "${info.datasourceName}" hanya menerima kind "table" di V1.`,
      attribute.span,
    );
  }

  if (datasource.providerKind === "mongodb" && info.kind !== "collection") {
    pushDiagnostic(
      diagnostics,
      "error",
      "source_provider_kind_mismatch",
      `Datasource MongoDB "${info.datasourceName}" hanya menerima kind "collection" di V1.`,
      attribute.span,
    );
  }

  if (datasource.providerKind === "neo4j" && info.kind !== "node" && info.kind !== "path") {
    pushDiagnostic(
      diagnostics,
      "error",
      "source_provider_kind_mismatch",
      `Datasource Neo4j "${info.datasourceName}" hanya menerima kind "node" atau read-only "path".`,
      attribute.span,
    );
  }

  const pathArgs = [info.start, info.via, info.bind, info.target];
  if (info.kind === "path") {
    const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
    const steps = info.via?.split("/") ?? [];
    const fields = model.items.filter(item => item.kind === "field");
    const bind = fields.find(f => f.name === info.bind);
    const target = fields.find(f => f.name === info.target);
    const id = fields.find(f => f.attributes.some(a => a.name === "id"));
    const key = (f: typeof bind) => f && f.fieldType.arity === "required" && ["String", "Int", "BigInt"].includes(f.fieldType.name);
    if (datasource.providerKind !== "neo4j" || !info.start || !identifier.test(info.start) ||
      steps.length < 1 || steps.length > 4 || steps.some(step => !identifier.test(step)) ||
      !key(bind) || !key(target) || bind === target || !id || id === bind || id === target ||
      id.fieldType.name !== "String" || id.fieldType.arity !== "required" || id.attributes.some(a => a.name === "map")) {
      pushDiagnostic(diagnostics, "error", "source_path_invalid", "Path sources require Neo4j, start label, 1–4 outgoing via types, distinct required String/Int/BigInt bind and target fields, and a separate unmapped String @id.", attribute.span);
    }
  } else if (pathArgs.some(value => value !== undefined)) {
    pushDiagnostic(diagnostics, "error", "source_path_arguments_not_allowed", "start/via/bind/target are only valid for path sources.", attribute.span);
  }

  if (info.schema && datasource.providerKind !== "sql") {
    pushDiagnostic(
      diagnostics,
      "error",
      "source_schema_not_allowed",
      `Named argument "schema" pada @@source model "${model.name}" hanya valid untuk datasource SQL.`,
      attribute.span,
    );
  }

  return info;
}

function parseFieldListModelAttribute(
  model: ModelBlockNode,
  attribute: ModelAttributeNode,
  diagnostics: SchemaDiagnostic[],
): string[] {
  const positionalArgs = attribute.args.filter((arg) => arg.kind === "argument");

  if (positionalArgs.length === 0) {
    pushDiagnostic(
      diagnostics,
      "error",
      "model_attribute_missing_field_list",
      `@@${attribute.name} pada model "${model.name}" harus memiliki field list sebagai positional argument pertama.`,
      attribute.span,
    );
    return [];
  }

  if (positionalArgs[0].value.kind !== "array") {
    pushDiagnostic(
      diagnostics,
      "error",
      "model_attribute_field_list_must_be_array",
      `@@${attribute.name} pada model "${model.name}" harus memakai array identifier, misalnya @@${attribute.name}([field]).`,
      positionalArgs[0].span,
    );
    return [];
  }

  return parseIdentifierArray(
    positionalArgs[0].value,
    diagnostics,
    "model_attribute_field_list_must_be_identifiers",
    `@@${attribute.name} pada model "${model.name}" harus berisi identifier field.`,
  );
}

function parseRelationAttribute(
  model: ModelBlockNode,
  field: FieldNode,
  diagnostics: SchemaDiagnostic[],
): RelationAttributeInfo | undefined {
  const relationAttributes = field.attributes.filter((attribute) => attribute.name === "relation");
  if (relationAttributes.length === 0) {
    return undefined;
  }

  if (relationAttributes.length > 1) {
    pushDiagnostic(
      diagnostics,
      "error",
      "duplicate_relation_attribute",
      `Field "${model.name}.${field.name}" hanya boleh memiliki satu @relation.`,
      relationAttributes[1].span,
    );
  }

  const attribute = relationAttributes[0];
  const positionalArgs = attribute.args.filter((arg) => arg.kind === "argument");
  const namedArgs = attribute.args.filter((arg) => arg.kind === "named_argument");
  const info: RelationAttributeInfo = {
    attribute,
    relationName: undefined,
    fields: undefined,
    references: undefined,
    onDelete: undefined,
    onUpdate: undefined,
  };

  if (positionalArgs.length > 1) {
    pushDiagnostic(
      diagnostics,
      "error",
      "relation_too_many_positional_arguments",
      `@relation pada field "${model.name}.${field.name}" hanya mendukung satu positional argument untuk nama relasi.`,
      attribute.span,
    );
  } else if (positionalArgs.length === 1) {
    if (positionalArgs[0].value.kind !== "string") {
      pushDiagnostic(
        diagnostics,
        "error",
        "relation_name_must_be_string",
        `Nama relasi pada field "${model.name}.${field.name}" harus berupa string literal.`,
        positionalArgs[0].span,
      );
    } else {
      info.relationName = positionalArgs[0].value.value;
    }
  }

  const seenNamedArgs = new Set<string>();
  for (const namedArg of namedArgs) {
    if (seenNamedArgs.has(namedArg.name)) {
      pushDiagnostic(
        diagnostics,
        "error",
        "duplicate_relation_named_argument",
        `@relation pada field "${model.name}.${field.name}" mengulang named argument "${namedArg.name}".`,
        namedArg.span,
      );
      continue;
    }

    seenNamedArgs.add(namedArg.name);

    if (!SUPPORTED_RELATION_NAMED_ARGS.has(namedArg.name)) {
      pushDiagnostic(
        diagnostics,
        "error",
        "unsupported_relation_named_argument",
        `@relation pada field "${model.name}.${field.name}" tidak mengenali named argument "${namedArg.name}" di V1.`,
        namedArg.span,
      );
      continue;
    }

    if (namedArg.name === "fields" || namedArg.name === "references") {
      if (namedArg.value.kind !== "array") {
        pushDiagnostic(
          diagnostics,
          "error",
          "relation_field_list_must_be_array",
          `Named argument "${namedArg.name}" pada field "${model.name}.${field.name}" harus berupa array identifier.`,
          namedArg.value.span,
        );
        continue;
      }

      const values = parseIdentifierArray(
        namedArg.value,
        diagnostics,
        "relation_field_list_must_be_identifiers",
        `Named argument "${namedArg.name}" pada field "${model.name}.${field.name}" harus berisi identifier field.`,
      );

      if (namedArg.name === "fields") {
        info.fields = values;
      } else {
        info.references = values;
      }

      continue;
    }

    if (namedArg.name === "onDelete") {
      info.onDelete = namedArg.value;
      continue;
    }

    if (namedArg.name === "onUpdate") {
      info.onUpdate = namedArg.value;
    }
  }

  const hasFields = info.fields !== undefined;
  const hasReferences = info.references !== undefined;

  if (hasFields !== hasReferences) {
    pushDiagnostic(
      diagnostics,
      "error",
      "relation_fields_references_must_be_together",
      `Field "${model.name}.${field.name}" harus mendeklarasikan "fields" dan "references" bersama-sama.`,
      attribute.span,
    );
  }

  return info;
}

function validateRelations(
  modelInfos: Map<string, ModelInfo>,
  diagnostics: SchemaDiagnostic[],
): void {
  const checkedOwnerKeys = new Set<string>();

  for (const modelInfo of modelInfos.values()) {
    for (const fieldInfo of modelInfo.fieldsByName.values()) {
      if (fieldInfo.kind !== "model") {
        continue;
      }

      const targetModel = modelInfos.get(fieldInfo.node.fieldType.name);
      if (!targetModel) {
        continue;
      }

      const isCrossSource = isCrossSourceRelation(modelInfo, targetModel);

      if (isCrossSource && !fieldInfo.relation) {
        pushDiagnostic(
          diagnostics,
          "error",
          "cross_source_relation_requires_explicit_relation",
          `Field "${modelInfo.node.name}.${fieldInfo.node.name}" adalah relasi lintas source dan harus memakai @relation(...) secara eksplisit.`,
          fieldInfo.node.span,
        );
      }

      if (!fieldInfo.relation) {
        continue;
      }

      validateRelationOwnerLocalFields(modelInfo, fieldInfo, targetModel, diagnostics);

      if (!isCrossSource) {
        continue;
      }

      if (fieldInfo.relation.onDelete || fieldInfo.relation.onUpdate) {
        pushDiagnostic(
          diagnostics,
          "error",
          "cross_source_relation_referential_action_unsupported",
          `Field "${modelInfo.node.name}.${fieldInfo.node.name}" tidak boleh memakai onDelete/onUpdate pada relasi lintas source.`,
          fieldInfo.relation.attribute.span,
        );
      }

      const owner = resolveRelationOwner(modelInfo, fieldInfo, targetModel);
      if (!owner) {
        if (looksLikeImplicitManyToMany(modelInfo, fieldInfo, targetModel)) {
          pushDiagnostic(
            diagnostics,
            "error",
            "cross_source_relation_implicit_many_to_many_unsupported",
            `Relasi lintas source "${modelInfo.node.name}.${fieldInfo.node.name}" terlihat seperti implicit many-to-many dan tidak didukung di V1.`,
            fieldInfo.node.span,
          );
        } else {
          pushDiagnostic(
            diagnostics,
            "error",
            "cross_source_relation_requires_owner",
            `Relasi lintas source "${modelInfo.node.name}.${fieldInfo.node.name}" harus memiliki satu sisi owner dengan fields dan references.`,
            fieldInfo.node.span,
          );
        }
        continue;
      }

      const ownerKey = `${owner.model.node.name}.${owner.field.node.name}`;
      if (checkedOwnerKeys.has(ownerKey)) {
        continue;
      }

      checkedOwnerKeys.add(ownerKey);
      validateCrossSourceOwner(owner.model, owner.field, owner.targetModel, diagnostics);
    }
  }
}

function validateRelationOwnerLocalFields(
  modelInfo: ModelInfo,
  fieldInfo: FieldInfo,
  targetModel: ModelInfo,
  diagnostics: SchemaDiagnostic[],
): void {
  const relation = fieldInfo.relation;
  if (!relation?.fields || !relation.references) {
    return;
  }

  if (fieldInfo.node.fieldType.arity === "list") {
    pushDiagnostic(
      diagnostics,
      "error",
      "relation_owner_list_unsupported",
      `Field owner relation "${modelInfo.node.name}.${fieldInfo.node.name}" tidak boleh bertipe list.`,
      fieldInfo.node.span,
    );
  }

  for (const sourceFieldName of relation.fields) {
    const sourceField = modelInfo.fieldsByName.get(sourceFieldName);
    if (!sourceField) {
      pushDiagnostic(
        diagnostics,
        "error",
        "relation_source_field_not_found",
        `Field "${modelInfo.node.name}.${fieldInfo.node.name}" merujuk field source "${sourceFieldName}" yang tidak ada.`,
        relation.attribute.span,
      );
      continue;
    }

    if (
      sourceField.kind === "model" ||
      sourceField.kind === "type" ||
      sourceField.node.fieldType.arity === "list"
    ) {
      pushDiagnostic(
        diagnostics,
        "error",
        "relation_source_field_must_be_scalar",
        `Field source "${modelInfo.node.name}.${sourceFieldName}" pada relasi "${modelInfo.node.name}.${fieldInfo.node.name}" harus berupa scalar atau enum non-list.`,
        sourceField.node.span,
      );
    }
  }

  for (const referenceFieldName of relation.references) {
    const referenceField = targetModel.fieldsByName.get(referenceFieldName);
    if (!referenceField) {
      pushDiagnostic(
        diagnostics,
        "error",
        "relation_reference_field_not_found",
        `Field "${modelInfo.node.name}.${fieldInfo.node.name}" merujuk field target "${targetModel.node.name}.${referenceFieldName}" yang tidak ada.`,
        relation.attribute.span,
      );
      continue;
    }

    if (
      referenceField.kind === "model" ||
      referenceField.kind === "type" ||
      referenceField.node.fieldType.arity === "list"
    ) {
      pushDiagnostic(
        diagnostics,
        "error",
        "relation_reference_field_must_be_scalar",
        `Field target "${targetModel.node.name}.${referenceFieldName}" pada relasi "${modelInfo.node.name}.${fieldInfo.node.name}" harus berupa scalar atau enum non-list.`,
        referenceField.node.span,
      );
    }
  }
}

function validateCrossSourceOwner(
  ownerModel: ModelInfo,
  ownerField: FieldInfo,
  targetModel: ModelInfo,
  diagnostics: SchemaDiagnostic[],
): void {
  const relation = ownerField.relation;
  if (!relation?.fields || !relation.references) {
    return;
  }

  if (relation.fields.length !== 1 || relation.references.length !== 1) {
    pushDiagnostic(
      diagnostics,
      "error",
      "cross_source_relation_composite_key_unsupported",
      `Relasi lintas source "${ownerModel.node.name}.${ownerField.node.name}" hanya mendukung satu field pada fields dan references di V1.`,
      relation.attribute.span,
    );
    return;
  }

  const sourceFieldName = relation.fields[0];
  const referenceFieldName = relation.references[0];
  const sourceField = ownerModel.fieldsByName.get(sourceFieldName);
  const referenceField = targetModel.fieldsByName.get(referenceFieldName);

  if (!sourceField || !referenceField) {
    return;
  }

  if (sourceField.node.fieldType.name !== referenceField.node.fieldType.name) {
    pushDiagnostic(
      diagnostics,
      "error",
      "cross_source_relation_type_mismatch",
      `Relasi lintas source "${ownerModel.node.name}.${ownerField.node.name}" memiliki join key "${ownerModel.node.name}.${sourceFieldName}" dan "${targetModel.node.name}.${referenceFieldName}" dengan type yang berbeda.`,
      relation.attribute.span,
    );
  }

  if (!targetModel.uniqueFieldNames.has(referenceFieldName)) {
    pushDiagnostic(
      diagnostics,
      "error",
      "cross_source_relation_reference_field_not_unique",
      `Field target "${targetModel.node.name}.${referenceFieldName}" pada relasi lintas source harus berupa @id atau @unique.`,
      referenceField.node.span,
    );
  }

  if (
    !ownerModel.uniqueFieldNames.has(sourceFieldName) &&
    !ownerModel.indexedFieldNames.has(sourceFieldName)
  ) {
    pushDiagnostic(
      diagnostics,
      "warning",
      "cross_source_relation_source_field_not_indexed",
      `Field source "${ownerModel.node.name}.${sourceFieldName}" pada relasi lintas source sebaiknya diindeks dengan @@index([${sourceFieldName}]) atau dibuat @unique.`,
      sourceField.node.span,
    );
  }
}

function resolveRelationOwner(
  modelInfo: ModelInfo,
  fieldInfo: FieldInfo,
  targetModel: ModelInfo,
): { model: ModelInfo; field: FieldInfo; targetModel: ModelInfo } | undefined {
  if (fieldInfo.relation?.fields && fieldInfo.relation.references) {
    return {
      model: modelInfo,
      field: fieldInfo,
      targetModel,
    };
  }

  const backCandidates = findBackRelationCandidates(modelInfo, fieldInfo, targetModel).filter(
    (candidate) => candidate.relation?.fields && candidate.relation.references,
  );

  if (backCandidates.length !== 1) {
    return undefined;
  }

  return {
    model: targetModel,
    field: backCandidates[0],
    targetModel: modelInfo,
  };
}

function findBackRelationCandidates(
  modelInfo: ModelInfo,
  fieldInfo: FieldInfo,
  targetModel: ModelInfo,
): FieldInfo[] {
  const candidates = Array.from(targetModel.fieldsByName.values()).filter(
    (candidate) => candidate.kind === "model" && candidate.node.fieldType.name === modelInfo.node.name,
  );

  const relationName = fieldInfo.relation?.relationName;
  if (!relationName) {
    return candidates;
  }

  const namedMatches = candidates.filter(
    (candidate) => candidate.relation?.relationName === relationName,
  );

  return namedMatches.length > 0 ? namedMatches : candidates;
}

function looksLikeImplicitManyToMany(
  modelInfo: ModelInfo,
  fieldInfo: FieldInfo,
  targetModel: ModelInfo,
): boolean {
  if (fieldInfo.node.fieldType.arity !== "list") {
    return false;
  }

  const backCandidates = findBackRelationCandidates(modelInfo, fieldInfo, targetModel);
  return backCandidates.some(
    (candidate) =>
      candidate.node.fieldType.arity === "list" &&
      (!candidate.relation || (!candidate.relation.fields && !candidate.relation.references)),
  );
}

function isCrossSourceRelation(modelInfo: ModelInfo, targetModel: ModelInfo): boolean {
  return (
    modelInfo.sourceAttribute?.datasourceName !== undefined &&
    targetModel.sourceAttribute?.datasourceName !== undefined &&
    modelInfo.sourceAttribute.datasourceName !== targetModel.sourceAttribute.datasourceName
  );
}

function classifyProvider(provider?: string): DatasourceProviderKind {
  if (!provider) {
    return "unknown";
  }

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

function classifyFieldType(
  typeName: string,
  enumMap: Map<string, EnumBlockNode>,
  typeMap: Map<string, TypeBlockNode>,
  modelMap: Map<string, ModelBlockNode>,
): FieldKind {
  if (SCALAR_TYPES.has(typeName)) {
    return "scalar";
  }

  if (enumMap.has(typeName)) {
    return "enum";
  }

  if (typeMap.has(typeName)) {
    return "type";
  }

  if (modelMap.has(typeName)) {
    return "model";
  }

  return "unknown";
}

function parseIdentifierArray(
  expression: ExpressionNode,
  diagnostics: SchemaDiagnostic[],
  code: string,
  message: string,
): string[] {
  if (expression.kind !== "array") {
    pushDiagnostic(diagnostics, "error", code, message, expression.span);
    return [];
  }

  const values: string[] = [];
  for (const item of expression.items) {
    if (item.kind !== "identifier") {
      pushDiagnostic(diagnostics, "error", code, message, item.span);
      continue;
    }

    values.push(item.value);
  }

  return values;
}

function findAssignment(
  block: DatasourceBlockNode,
  name: string,
) {
  return block.entries.find((entry) => entry.name === name);
}

function hasFieldAttribute(field: FieldNode, attributeName: string): boolean {
  return field.attributes.some((attribute) => attribute.name === attributeName);
}

function pushDiagnostic(
  diagnostics: SchemaDiagnostic[],
  severity: SchemaDiagnosticSeverity,
  code: string,
  message: string,
  span: Span,
): void {
  diagnostics.push({
    severity,
    code,
    message,
    span,
  });
}
