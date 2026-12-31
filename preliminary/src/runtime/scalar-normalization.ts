export type ScalarNormalizationErrorCode =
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
