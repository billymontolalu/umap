import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export type CanonicalJson =
  | null
  | boolean
  | number
  | string
  | CanonicalJson[]
  | { [key: string]: CanonicalJson };

export function loadTaskExpectedPayload(taskId: string): CanonicalJson {
  return readCanonicalJsonFile(
    resolve(process.cwd(), "experiments/tasks", taskId, "expected.json"),
  );
}

export function loadBaselineExpectedPayload(
  baselineId: string,
  taskId: string,
): CanonicalJson {
  return readCanonicalJsonFile(
    resolve(process.cwd(), "experiments/baselines", baselineId, taskId, "expected.json"),
  );
}

export function canonicalizeValue(value: unknown): CanonicalJson {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string"
  ) {
    return value;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }

  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, nestedValue]) => [key, canonicalizeValue(nestedValue)]),
    );
  }

  return String(value);
}

export function countPayloadMismatches(
  expected: CanonicalJson,
  actual: CanonicalJson,
): number {
  if (typeof expected !== typeof actual || expected === null || actual === null) {
    return Object.is(expected, actual) ? 0 : 1;
  }

  if (
    typeof expected === "boolean" ||
    typeof expected === "number" ||
    typeof expected === "string"
  ) {
    return Object.is(expected, actual) ? 0 : 1;
  }

  if (Array.isArray(expected) || Array.isArray(actual)) {
    if (!Array.isArray(expected) || !Array.isArray(actual)) {
      return 1;
    }

    let mismatchCount = Math.abs(expected.length - actual.length);
    const sharedLength = Math.min(expected.length, actual.length);
    for (let index = 0; index < sharedLength; index += 1) {
      mismatchCount += countPayloadMismatches(expected[index]!, actual[index]!);
    }
    return mismatchCount;
  }

  const expectedObject = expected as Record<string, CanonicalJson>;
  const actualObject = actual as Record<string, CanonicalJson>;
  const keys = Array.from(
    new Set([...Object.keys(expectedObject), ...Object.keys(actualObject)]),
  ).sort();

  let mismatchCount = 0;
  for (const key of keys) {
    if (!(key in expectedObject) || !(key in actualObject)) {
      mismatchCount += 1;
      continue;
    }
    mismatchCount += countPayloadMismatches(expectedObject[key]!, actualObject[key]!);
  }

  return mismatchCount;
}

function readCanonicalJsonFile(filePath: string): CanonicalJson {
  return JSON.parse(readFileSync(filePath, "utf8")) as CanonicalJson;
}
