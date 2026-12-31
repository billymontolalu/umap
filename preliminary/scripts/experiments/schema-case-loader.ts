import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export type SchemaValidationBoundary = "parse" | "validate" | "normalize";

export interface SchemaValidationCaseMetadata {
  caseId: string;
  title: string;
  summary: string;
  expectedOutcome: "rejects";
  expectedBoundary: SchemaValidationBoundary;
  expectedDiagnosticCodes: string[];
}

const SCHEMA_CASES_ROOT = resolve(process.cwd(), "experiments/schema-cases");

export function listSchemaValidationCaseIds(): string[] {
  return readdirSync(SCHEMA_CASES_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export function loadSchemaValidationCaseMetadata(
  caseId: string,
): SchemaValidationCaseMetadata {
  const filePath = resolve(SCHEMA_CASES_ROOT, caseId, "meta.json");
  const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;

  if (!isSchemaValidationCaseMetadata(parsed, caseId)) {
    throw new Error(
      `Schema validation metadata "${caseId}" tidak valid sebagai SchemaValidationCaseMetadata.`,
    );
  }

  return parsed;
}

export function loadSchemaValidationCaseSource(caseId: string): string {
  const filePath = resolve(SCHEMA_CASES_ROOT, caseId, "schema.umap");
  return readFileSync(filePath, "utf8");
}

function isSchemaValidationCaseMetadata(
  value: unknown,
  caseId: string,
): value is SchemaValidationCaseMetadata {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    candidate.caseId === caseId &&
    typeof candidate.title === "string" &&
    typeof candidate.summary === "string" &&
    candidate.expectedOutcome === "rejects" &&
    (candidate.expectedBoundary === "parse" ||
      candidate.expectedBoundary === "validate" ||
      candidate.expectedBoundary === "normalize") &&
    Array.isArray(candidate.expectedDiagnosticCodes) &&
    candidate.expectedDiagnosticCodes.every((code) => typeof code === "string")
  );
}
