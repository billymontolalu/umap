import type { NormalizedField, NormalizedSchemaGraph } from "../schema/normalize.ts";

export class JoinKeyEncodingError extends Error {
  readonly code = "join_key_encoding_invalid";
  constructor(field: string, provider: string) {
    super(`Join key "${field}" is outside the declared domain or ${provider} parameter range.`);
    this.name = "JoinKeyEncodingError";
  }
}

export function validateJoinParameter(field: NormalizedField, value: unknown, provider: string): string | number | bigint {
  const valid = field.kind === "scalar" && field.arity !== "list" && (
    (field.type === "String" && typeof value === "string") ||
    (field.type === "Int" && typeof value === "number" && Number.isSafeInteger(value)) ||
    (field.type === "BigInt" && typeof value === "bigint")
  );
  if (!valid || (typeof value === "bigint" && (provider === "mongodb" || provider === "neo4j") &&
    (value < -(1n << 63n) || value > (1n << 63n) - 1n))) {
    throw new JoinKeyEncodingError(field.name, provider);
  }
  return value as string | number | bigint;
}

// Native ObjectId-to-string mapping is not invertible without physical-type metadata.
export function isSchemaRelationKey(schema: NormalizedSchemaGraph, modelName: string, fieldName: string): boolean {
  return Object.values(schema.models).some(model => Object.values(model.fields).some(field => {
    const relation = field.relation;
    return relation?.owner && (
      (model.name === modelName && relation.sourceFields.includes(fieldName)) ||
      (relation.targetModel === modelName && relation.targetFields.includes(fieldName))
    );
  }));
}
