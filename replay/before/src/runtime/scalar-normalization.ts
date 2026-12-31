export type ScalarNormalizationErrorCode =
  | "scalar_string_invalid_value"
  | "scalar_int_invalid_value"
  | "scalar_float_invalid_value"
  | "scalar_bigint_invalid_value"
  | "scalar_boolean_invalid_value"
  | "scalar_datetime_invalid_value"
  | "scalar_bytes_invalid_value"
  | "scalar_decimal_invalid_canonical_value";

export class ScalarNormalizationError extends Error {
  readonly code: ScalarNormalizationErrorCode;

  constructor(code: ScalarNormalizationErrorCode, message: string) {
    super(message);
    this.name = "ScalarNormalizationError";
    this.code = code;
  }
}

const CANONICAL_DECIMAL_PATTERN = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;
const INTEGER_PATTERN = /^-?(0|[1-9][0-9]*)$/;
const FLOAT_PATTERN = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;

function invalidScalar(code: ScalarNormalizationErrorCode): never {
  // Do not include database values in diagnostics (they may contain sensitive data).
  throw new ScalarNormalizationError(code, `Value is outside the accepted domain (${code}).`);
}

function hasScalarMethod<T extends string>(value: unknown, name: T): value is Record<T, () => unknown> {
  return typeof value === "object" && value !== null &&
    typeof (value as Record<string, unknown>)[name] === "function";
}

function unwrapInteger(value: unknown, code: ScalarNormalizationErrorCode): unknown {
  // Long / Neo4j Integer must not pass through a lossy JS number conversion.
  try {
    if (hasScalarMethod(value, "toBigInt")) return value.toBigInt();
  } catch {
    invalidScalar(code);
  }
  return value;
}

export function normalizeString(value: unknown): string {
  if (typeof value === "string") return value;
  return invalidScalar("scalar_string_invalid_value");
}

export function normalizeInt(value: unknown): number {
  const code = "scalar_int_invalid_value";
  const candidate = unwrapInteger(value, code);
  if (typeof candidate === "number") {
    if (Number.isSafeInteger(candidate)) return candidate;
  } else if (typeof candidate === "bigint" ||
    (typeof candidate === "string" && INTEGER_PATTERN.test(candidate))) {
    const exact = BigInt(candidate);
    if (exact >= BigInt(Number.MIN_SAFE_INTEGER) && exact <= BigInt(Number.MAX_SAFE_INTEGER)) {
      return Number(exact);
    }
  }
  return invalidScalar(code);
}

export function normalizeFloat(value: unknown): number {
  const code = "scalar_float_invalid_value";
  let candidate = value;
  try {
    if (hasScalarMethod(candidate, "toNumber")) candidate = candidate.toNumber();
  } catch {
    invalidScalar(code);
  }
  if (typeof candidate === "number" || typeof candidate === "bigint" ||
    (typeof candidate === "string" && FLOAT_PATTERN.test(candidate))) {
    const result = Number(candidate);
    if (Number.isFinite(result)) return result;
  }
  return invalidScalar(code);
}

export function normalizeBigInt(value: unknown): bigint {
  const code = "scalar_bigint_invalid_value";
  const candidate = unwrapInteger(value, code);
  if (typeof candidate === "bigint") return candidate;
  if ((typeof candidate === "number" && Number.isSafeInteger(candidate)) ||
    (typeof candidate === "string" && INTEGER_PATTERN.test(candidate))) {
    return BigInt(candidate);
  }
  return invalidScalar(code);
}

export function normalizeBoolean(value: unknown): boolean {
  const candidate = unwrapInteger(value, "scalar_boolean_invalid_value");
  if (typeof candidate === "boolean") return candidate;
  if (candidate === 0 || candidate === 0n) return false;
  if (candidate === 1 || candidate === 1n) return true;
  if (typeof candidate === "string") {
    const lower = candidate.toLowerCase();
    if (lower === "true" || lower === "1") return true;
    if (lower === "false" || lower === "0") return false;
  }
  return invalidScalar("scalar_boolean_invalid_value");
}

export function normalizeDate(value: unknown): Date {
  const code = "scalar_datetime_invalid_value";
  let candidate = value;
  try {
    if (hasScalarMethod(candidate, "toStandardDate")) candidate = candidate.toStandardDate();
  } catch {
    invalidScalar(code);
  }
  const date = candidate instanceof Date ? candidate :
    typeof candidate === "string" || typeof candidate === "number" ? new Date(candidate) : undefined;
  if (date && Number.isFinite(date.getTime())) return date;
  return invalidScalar(code);
}

export function normalizeBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  // Neo4j uses signed bytes; reinterpret the bits without truncating numeric arrays.
  if (value instanceof Int8Array) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value) && Array.from(value).every(
    item => typeof item === "number" && Number.isInteger(item) && item >= 0 && item <= 255,
  )) return new Uint8Array(value);
  return invalidScalar("scalar_bytes_invalid_value");
}

export function normalizeCanonicalDecimal(value: unknown): string {
  const candidate = coerceDecimalCandidate(value);

  if (!CANONICAL_DECIMAL_PATTERN.test(candidate)) {
    throw new ScalarNormalizationError(
      "scalar_decimal_invalid_canonical_value",
      `Value ${describeScalarInput(value)} does not normalize to a canonical Decimal literal.`,
    );
  }

  return candidate;
}

function coerceDecimalCandidate(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new ScalarNormalizationError(
        "scalar_decimal_invalid_canonical_value",
        `Non-finite number ${describeScalarInput(value)} cannot be normalized as Decimal.`,
      );
    }

    return String(value);
  }

  if (typeof value === "bigint") {
    return value.toString();
  }

  try {
    return String(value);
  } catch {
    throw new ScalarNormalizationError(
      "scalar_decimal_invalid_canonical_value",
      `Value ${describeScalarInput(value)} cannot be coerced into a canonical Decimal literal.`,
    );
  }
}

function describeScalarInput(value: unknown): string {
  if (typeof value === "string") {
    return JSON.stringify(value);
  }

  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }

  if (value === null) {
    return "null";
  }

  if (value === undefined) {
    return "undefined";
  }

  if (typeof value === "object") {
    const tag = Object.prototype.toString.call(value);
    try {
      const rendered = String(value);
      return `${tag} -> ${JSON.stringify(rendered)}`;
    } catch {
      return tag;
    }
  }

  return String(value);
}
