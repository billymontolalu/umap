import { createHash } from "node:crypto";
import type { NormalizedSchemaGraph } from "./normalize.ts";

// Bump when the generated-client/runtime contract protocol changes incompatibly.
export const CONTRACT_PROTOCOL = "umap-contract-v1";

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).filter(key => object[key] !== undefined).sort()
      .map(key => `${JSON.stringify(key)}:${canonical(object[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Identity of normalized contract metadata, not database contents or credentials. */
export function schemaContractIdentity(schema: NormalizedSchemaGraph): string {
  const { models, types, enums } = schema;
  const datasources = Object.fromEntries(Object.entries(schema.datasources).map(([name, source]) =>
    [name, { name: source.name, provider: source.provider, providerKind: source.providerKind }]));
  const digest = createHash("sha256").update(canonical({ models, types, enums, datasources })).digest("hex");
  return `${CONTRACT_PROTOCOL}:${digest}`;
}
