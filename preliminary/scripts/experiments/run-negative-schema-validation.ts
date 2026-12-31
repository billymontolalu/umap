import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import {
  formatThrownUMapError,
  normalizeSchema,
  parseSchema,
  validateSchema,
} from "../../src/index.ts";
import { prepareRunArtifacts } from "./run-artifacts.ts";
import {
  listSchemaValidationCaseIds,
  loadSchemaValidationCaseMetadata,
  loadSchemaValidationCaseSource,
} from "./schema-case-loader.ts";
import type {
  SchemaValidationBoundary,
  SchemaValidationCaseMetadata,
} from "./schema-case-loader.ts";

interface CliOptions {
  out?: string | undefined;
  json: boolean;
  label?: string | undefined;
  runId?: string | undefined;
  sampleId?: string | undefined;
}

export const NEGATIVE_SCHEMA_SUITE_ID = "schema-negative-v1";

export interface NegativeSchemaValidationCase {
  metadata: SchemaValidationCaseMetadata;
  source: string;
}

export interface NegativeSchemaValidationRecord {
  suiteId: string;
  sampleId: string;
  expectedOutcome: "rejects";
  expectedBoundary: SchemaValidationBoundary;
  actualOutcome: "rejects" | "conforms";
  actualBoundary: SchemaValidationBoundary | "none";
  pass: boolean;
  validationOk: boolean | null;
  normalizationOk: boolean | null;
  expectedDiagnosticCodes: string[];
  actualDiagnosticCodes: string[];
  durationMs: number;
  failureKind: string | null;
}

async function main() {
  const options = parseCliOptions(process.argv.slice(2));
  const cases = buildNegativeSchemaValidationCases();
  const selectedCases = options.sampleId
    ? cases.filter((sample) => sample.metadata.caseId === options.sampleId)
    : cases;

  if (selectedCases.length === 0) {
    throw new Error(
      options.sampleId
        ? `Schema validation sample "${options.sampleId}" tidak ditemukan.`
        : "Tidak ada negative schema validation case yang tersedia.",
    );
  }

  const records: NegativeSchemaValidationRecord[] = [];
  let outputPath = options.out;

  if (options.runId) {
    const prepared = prepareRunArtifacts({
      runId: options.runId,
      label: options.label,
      suite: "validation",
      scriptName: "run-negative-schema-validation",
      argv: process.argv.slice(2),
      taskIds: [],
      datasetIds: [],
      schemaIds: ["negative-schema-v1"],
      sampleIds: selectedCases.map((sample) => sample.metadata.caseId),
      seeds: [0],
    });
    outputPath = outputPath ?? resolve(prepared.rootDir, "schema-validation.ndjson");
  }

  for (const sample of selectedCases) {
    records.push(await runNegativeSchemaValidationCase(sample));
  }

  if (outputPath) {
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(
      outputPath,
      records.map((record) => JSON.stringify(record)).join("\n") + "\n",
      "utf8",
    );
  }

  if (options.json) {
    console.log(JSON.stringify(records, null, 2));
    return;
  }

  console.log(renderNegativeSchemaValidationSummary(records, outputPath));
}

export function buildNegativeSchemaValidationCases(): NegativeSchemaValidationCase[] {
  return listSchemaValidationCaseIds().map((caseId) => ({
    metadata: loadSchemaValidationCaseMetadata(caseId),
    source: loadSchemaValidationCaseSource(caseId),
  }));
}

export async function runNegativeSchemaValidationCase(
  sample: NegativeSchemaValidationCase,
): Promise<NegativeSchemaValidationRecord> {
  const startedAt = performance.now();

  try {
    const ast = parseSchema(sample.source);
    const validation = validateSchema(ast);
    const normalization = normalizeSchema(ast);
    const actualBoundary = !validation.ok
      ? "validate"
      : !normalization.ok
        ? "normalize"
        : "none";
    const actualOutcome = actualBoundary === "none" ? "conforms" : "rejects";
    const actualDiagnosticCodes = Array.from(
      new Set(
        [
          ...validation.diagnostics.map((diagnostic) => diagnostic.code),
          ...normalization.diagnostics.map((diagnostic) => diagnostic.code),
        ].sort(),
      ),
    );
    const missingCodes = sample.metadata.expectedDiagnosticCodes.filter(
      (code) => !actualDiagnosticCodes.includes(code),
    );
    const pass =
      actualOutcome === sample.metadata.expectedOutcome &&
      actualBoundary === sample.metadata.expectedBoundary &&
      missingCodes.length === 0;

    return {
      suiteId: NEGATIVE_SCHEMA_SUITE_ID,
      sampleId: sample.metadata.caseId,
      expectedOutcome: sample.metadata.expectedOutcome,
      expectedBoundary: sample.metadata.expectedBoundary,
      actualOutcome,
      actualBoundary,
      pass,
      validationOk: validation.ok,
      normalizationOk: normalization.ok,
      expectedDiagnosticCodes: [...sample.metadata.expectedDiagnosticCodes],
      actualDiagnosticCodes,
      durationMs: performance.now() - startedAt,
      failureKind: pass
        ? null
        : buildFailureKind(
            sample.metadata.expectedBoundary,
            actualBoundary,
            missingCodes,
          ),
    };
  } catch (error) {
    const issue = formatThrownUMapError(error);
    const actualDiagnosticCodes = [issue?.code ?? "unhandled_error"];
    const actualBoundary: SchemaValidationBoundary = "parse";
    const missingCodes = sample.metadata.expectedDiagnosticCodes.filter(
      (code) => !actualDiagnosticCodes.includes(code),
    );
    const pass =
      sample.metadata.expectedBoundary === actualBoundary &&
      missingCodes.length === 0;

    return {
      suiteId: NEGATIVE_SCHEMA_SUITE_ID,
      sampleId: sample.metadata.caseId,
      expectedOutcome: sample.metadata.expectedOutcome,
      expectedBoundary: sample.metadata.expectedBoundary,
      actualOutcome: "rejects",
      actualBoundary,
      pass,
      validationOk: null,
      normalizationOk: null,
      expectedDiagnosticCodes: [...sample.metadata.expectedDiagnosticCodes],
      actualDiagnosticCodes,
      durationMs: performance.now() - startedAt,
      failureKind: pass
        ? null
        : buildFailureKind(
            sample.metadata.expectedBoundary,
            actualBoundary,
            missingCodes,
          ),
    };
  }
}

export function renderNegativeSchemaValidationSummary(
  records: NegativeSchemaValidationRecord[],
  outputPath?: string | undefined,
): string {
  const passed = records.filter((record) => record.pass).length;
  const lines = [
    `Negative schema validation suite: ${passed}/${records.length} samples passed.`,
  ];

  for (const record of records) {
    lines.push(
      `${record.pass ? "PASS" : "FAIL"} ${record.sampleId} ` +
        `[expected=${record.expectedBoundary}/${record.expectedOutcome} ` +
        `actual=${record.actualBoundary}/${record.actualOutcome}] ` +
        `(${record.durationMs.toFixed(2)} ms)`,
    );

    if (record.failureKind) {
      lines.push(`  ${record.failureKind}`);
    }
  }

  if (outputPath) {
    lines.push(`NDJSON ditulis ke ${outputPath}`);
  }

  return lines.join("\n");
}

function parseCliOptions(argv: string[]): CliOptions {
  const options: CliOptions = {
    json: false,
  };

  for (const argument of argv) {
    if (argument === "--json") {
      options.json = true;
      continue;
    }

    const [flag, rawValue] = argument.split("=", 2);
    if (rawValue === undefined) {
      throw new Error(`Argument "${argument}" harus memakai format --name=value.`);
    }

    switch (flag) {
      case "--out":
        options.out = resolve(process.cwd(), rawValue);
        break;
      case "--label":
        options.label = rawValue;
        break;
      case "--run-id":
        options.runId = rawValue;
        break;
      case "--sample":
        options.sampleId = rawValue;
        break;
      default:
        throw new Error(`Argument "${flag}" tidak dikenal.`);
    }
  }

  return options;
}

function buildFailureKind(
  expectedBoundary: SchemaValidationBoundary,
  actualBoundary: SchemaValidationBoundary | "none",
  missingCodes: string[],
): string {
  if (expectedBoundary !== actualBoundary) {
    return `expected_boundary_${expectedBoundary}_but_got_${actualBoundary}`;
  }

  if (missingCodes.length > 0) {
    return `missing_diagnostic_codes:${missingCodes.join(",")}`;
  }

  return "unexpected_schema_validation_outcome";
}

if (import.meta.main) {
  await main();
}
