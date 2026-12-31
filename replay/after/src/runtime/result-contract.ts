import type { NormalizedField, NormalizedSchemaGraph } from "../schema/normalize.ts";
import type { ConnectorRow } from "./connector.ts";
import { normalizeCanonicalDecimal } from "./scalar-normalization.ts";

export type ResultContractErrorCode =
  | "result_required_field_missing" | "result_list_expected" | "result_list_item_null"
  | "result_object_expected" | "result_enum_invalid" | "result_scalar_invalid";

export class ResultContractError extends Error {
  constructor(readonly code: ResultContractErrorCode, readonly path: string) {
    super(`Read result violates ${code} at "${path}".`);
    this.name = "ResultContractError";
  }
}

type Selection = Map<string, true | Selection>;
function selectionTree(paths: string[]): Selection {
  const root: Selection = new Map();
  for (const path of paths) {
    let tree = root;
    const parts = path.split(".");
    for (let i = 0; i < parts.length; i++) {
      const key = parts[i]!;
      if (i === parts.length - 1) { tree.set(key, true); break; }
      const existing = tree.get(key);
      if (existing === true) break;
      const child = existing ?? new Map();
      tree.set(key, child);
      tree = child;
    }
  }
  return root;
}

export interface ReadContractOptions {
  physicalNames?: boolean;
  normalizeScalar?: (field: NormalizedField, value: unknown) => unknown;
}

// Validate exactly the selected/operational paths, never every declared field by default.
export function conformReadRow(
  schema: NormalizedSchemaGraph, modelName: string, paths: string[], row: unknown,
  options: ReadContractOptions = {},
): ConnectorRow {
  return prepareReadRowContract(schema, modelName, paths, options)(row);
}

// Fetch-local preparation only: no global cache or skipped row validation.
// Paths are snapshotted; schema/options must remain stable during a fetch.
export function prepareReadRowContract(
  schema: NormalizedSchemaGraph, modelName: string, paths: string[],
  options: ReadContractOptions = {},
): (row: unknown) => ConnectorRow {
  const tree = selectionTree(paths);
  function fail(code: ResultContractErrorCode, path: string): never {
    throw new ResultContractError(code, path);
  }
  function record(fields: Record<string, NormalizedField>, tree: Selection, input: unknown, path: string): ConnectorRow {
    if (typeof input !== "object" || input === null ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input))) fail("result_object_expected", path);
    const raw = input as ConnectorRow;
    return Object.fromEntries([...tree].map(([name, node]) => {
      const field = fields[name];
      if (!field) throw new Error(`Invalid read contract path: ${path}.${name}`);
      const physical = options.physicalNames ? field.mappedName ?? name : name;
      const value = Object.hasOwn(raw, physical) ? raw[physical] : undefined;
      return [name, fieldValue(field, node, value, `${path}.${name}`)];
    }));
  }
  function fieldValue(field: NormalizedField, node: true | Selection, value: unknown, path: string): unknown {
    if (value === undefined || value === null) {
      if (field.arity === "list") return [];
      if (field.arity === "optional") return null;
      return fail("result_required_field_missing", path);
    }
    if (field.arity === "list") {
      if (!Array.isArray(value)) return fail("result_list_expected", path);
      return Array.from(value, (item, index) => {
        if (item === null || item === undefined) return fail("result_list_item_null", `${path}[${index}]`);
        return single(field, node, item, `${path}[${index}]`);
      });
    }
    return single(field, node, value, path);
  }
  function single(field: NormalizedField, node: true | Selection, value: unknown, path: string): unknown {
    if (field.kind === "type") {
      const fields = schema.types[field.type]!.fields;
      return record(fields, node === true ? new Map(Object.keys(fields).map(name => [name, true])) : node, value, path);
    }
    const normalized = options.normalizeScalar ? options.normalizeScalar(field, value) : value;
    if (field.kind === "enum") {
      if (typeof normalized !== "string" || !schema.enums[field.type]?.values.includes(normalized)) fail("result_enum_invalid", path);
    } else if (!canonicalScalar(field.type, normalized)) fail("result_scalar_invalid", path);
    return normalized;
  }
  return row => record(schema.models[modelName]!.fields, tree, row, modelName);
}

function canonicalScalar(type: string, value: unknown): boolean {
  switch (type) {
    case "String": return typeof value === "string";
    case "Int": return typeof value === "number" && Number.isSafeInteger(value);
    case "Float": return typeof value === "number" && Number.isFinite(value);
    case "BigInt": return typeof value === "bigint";
    case "Boolean": return typeof value === "boolean";
    case "DateTime": return value instanceof Date && Number.isFinite(value.getTime());
    case "Bytes": return value instanceof Uint8Array;
    case "Decimal":
      if (typeof value !== "string") return false;
      try { return normalizeCanonicalDecimal(value) === value; } catch { return false; }
    case "Json": return true;
    default: return false;
  }
}
