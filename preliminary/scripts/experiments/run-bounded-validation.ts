import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import {
  buildReferenceResultShape,
  executeQuery,
  MemoryConnector,
  normalizeSchema,
  parseSchema,
  ReferenceShapeError,
  renderReferenceShapeTypeScript,
  validateValueAgainstReferenceShape,
} from "../../src/index.ts";
import type {
  BuildQueryPlanInput,
  ConnectorRegistry,
  NormalizedSchemaGraph,
  QueryArgs,
  QueryPlannerError,
  RuntimeExecutionError,
} from "../../src/index.ts";
import { checkTypeWitness } from "./type-witness.ts";
import { loadVersionedTaskInput } from "./task-loader.ts";
import { prepareRunArtifacts } from "./run-artifacts.ts";
import {
  buildStaticD5SocialRows,
  buildStaticHospitalRows,
  buildStaticSocialRows,
} from "./static-fixtures.ts";

interface CliOptions {
  out?: string | undefined;
  json: boolean;
  label?: string | undefined;
  runId?: string | undefined;
  seed: number;
  sampleId?: string | undefined;
}

export const BOUNDED_SUITE_ID = "bounded-core-v1";

export interface ValidationRecord {
  suiteId: string;
  sampleId: string;
  seed: number;
  schemaId: string;
  queryId: string;
  datasetId: string;
  providerSet: string[];
  expectedOutcome: "conforms" | "rejects";
  actualOutcome: "conforms" | "rejects" | "mismatch";
  pass: boolean;
  failureKind: string | null;
  durationMs: number;
  typeWitnessPass?: boolean | undefined;
  typeWitnessFailure?: string | null | undefined;
  typeWitnessFile?: string | undefined;
  referenceType?: string | undefined;
}

export interface BoundedValidationCase {
  suiteId?: string | undefined;
  sampleId: string;
  schemaId: string;
  datasetId: string;
  queryId: string;
  expectedOutcome: ValidationRecord["expectedOutcome"];
  generatedModulePath: string;
  loadSchema: () => NormalizedSchemaGraph;
  createConnectors: () => ConnectorRegistry;
  input: BuildQueryPlanInput;
}

async function main() {
  const options = parseCliOptions(process.argv.slice(2));
  const cases = buildBoundedValidationCases();
  const selectedCases = options.sampleId
    ? cases.filter((sample) => sample.sampleId === options.sampleId)
    : cases;

  if (selectedCases.length === 0) {
    throw new Error(
      options.sampleId
        ? `Sample "${options.sampleId}" tidak ditemukan.`
        : "Tidak ada bounded validation case yang tersedia.",
    );
  }

  const records: ValidationRecord[] = [];
  let outputPath = options.out;

  if (options.runId) {
    const prepared = prepareRunArtifacts({
      runId: options.runId,
      label: options.label,
      suite: "validation",
      scriptName: "run-bounded-validation",
      argv: process.argv.slice(2),
      taskIds: selectedCases.map((sample) => sample.queryId),
      datasetIds: selectedCases.map((sample) => sample.datasetId),
      schemaIds: selectedCases.map((sample) => sample.schemaId),
      sampleIds: selectedCases.map((sample) => sample.sampleId),
      seeds: [options.seed],
    });
    outputPath = outputPath ?? prepared.validationPath;
  }

  for (const sample of selectedCases) {
    records.push(await runValidationCase(sample, options.seed));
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

  console.log(renderSummary(records, outputPath));
}

export async function runValidationCase(
  sample: BoundedValidationCase,
  seed: number,
): Promise<ValidationRecord> {
  const startedAt = performance.now();
  const suiteId = sample.suiteId ?? BOUNDED_SUITE_ID;
  const schema = sample.loadSchema();
  const providerSet = collectProviderSet(schema);

  if (sample.expectedOutcome === "rejects") {
    try {
      await executeQuery(
        schema,
        sample.createConnectors(),
        sample.input,
      );

      return {
        suiteId,
        sampleId: sample.sampleId,
        seed,
        schemaId: sample.schemaId,
        queryId: sample.queryId,
        datasetId: sample.datasetId,
        providerSet,
        expectedOutcome: sample.expectedOutcome,
        actualOutcome: "conforms",
        pass: false,
        failureKind: "expected_rejection_but_query_succeeded",
        durationMs: performance.now() - startedAt,
      };
    } catch (error) {
      return {
        suiteId,
        sampleId: sample.sampleId,
        seed,
        schemaId: sample.schemaId,
        queryId: sample.queryId,
        datasetId: sample.datasetId,
        providerSet,
        expectedOutcome: sample.expectedOutcome,
        actualOutcome: "rejects",
        pass: true,
        failureKind: formatFailureKind(error),
        durationMs: performance.now() - startedAt,
      };
    }
  }

  try {
    const shape = buildReferenceResultShape(schema, sample.input);
    const typeWitness = checkTypeWitness(sample, shape);
    const result = await executeQuery(
      schema,
      sample.createConnectors(),
      sample.input,
    );
    const conformance = validateValueAgainstReferenceShape(result, shape);
    const pass = conformance.ok && typeWitness.ok;
    const actualOutcome = pass ? "conforms" : "mismatch";

    return {
      suiteId,
      sampleId: sample.sampleId,
      seed,
      schemaId: sample.schemaId,
      queryId: sample.queryId,
      datasetId: sample.datasetId,
      providerSet,
      expectedOutcome: sample.expectedOutcome,
      actualOutcome,
      pass,
      failureKind:
        !typeWitness.ok
          ? typeWitness.failureText ?? "type_witness_mismatch"
          : conformance.ok
            ? null
          : conformance.issues[0]?.message ?? "runtime_shape_mismatch",
      durationMs: performance.now() - startedAt,
      typeWitnessPass: typeWitness.ok,
      typeWitnessFailure: typeWitness.failureText,
      typeWitnessFile: typeWitness.filePath,
      referenceType: renderReferenceShapeTypeScript(shape),
    };
  } catch (error) {
    return {
      suiteId,
      sampleId: sample.sampleId,
      seed,
      schemaId: sample.schemaId,
      queryId: sample.queryId,
      datasetId: sample.datasetId,
      providerSet,
      expectedOutcome: sample.expectedOutcome,
      actualOutcome: "rejects",
      pass: false,
      failureKind: formatFailureKind(error),
      durationMs: performance.now() - startedAt,
    };
  }
}

export function buildBoundedValidationCases(): BoundedValidationCase[] {
  return [
    {
      suiteId: BOUNDED_SUITE_ID,
      sampleId: "social_nested_select",
      schemaId: "social-app",
      datasetId: "D1",
      queryId: "T1",
      expectedOutcome: "conforms",
      generatedModulePath: "examples/schema/generated/index.ts",
      loadSchema: loadSocialSchema,
      createConnectors: createSocialConnectors,
      input: loadVersionedTaskInput("T1"),
    },
    {
      suiteId: BOUNDED_SUITE_ID,
      sampleId: "social_relation_filter",
      schemaId: "social-app",
      datasetId: "D1",
      queryId: "T2",
      expectedOutcome: "conforms",
      generatedModulePath: "examples/schema/generated/index.ts",
      loadSchema: loadSocialSchema,
      createConnectors: createSocialConnectors,
      input: loadVersionedTaskInput("T2"),
    },
    {
      suiteId: BOUNDED_SUITE_ID,
      sampleId: "social_embedded_select",
      schemaId: "social-app",
      datasetId: "D1",
      queryId: "V1",
      expectedOutcome: "conforms",
      generatedModulePath: "examples/schema/generated/index.ts",
      loadSchema: loadSocialSchema,
      createConnectors: createSocialConnectors,
      input: loadVersionedTaskInput("V1"),
    },
    {
      suiteId: BOUNDED_SUITE_ID,
      sampleId: "d5_nested_select",
      schemaId: "d5-social",
      datasetId: "D5",
      queryId: "T8",
      expectedOutcome: "conforms",
      generatedModulePath: "examples/schema/generated-d5-social/index.ts",
      loadSchema: loadD5SocialSchema,
      createConnectors: createD5SocialConnectors,
      input: loadVersionedTaskInput("T8"),
    },
    {
      suiteId: BOUNDED_SUITE_ID,
      sampleId: "d5_relation_filter",
      schemaId: "d5-social",
      datasetId: "D5",
      queryId: "T9",
      expectedOutcome: "conforms",
      generatedModulePath: "examples/schema/generated-d5-social/index.ts",
      loadSchema: loadD5SocialSchema,
      createConnectors: createD5SocialConnectors,
      input: loadVersionedTaskInput("T9"),
    },
    {
      suiteId: BOUNDED_SUITE_ID,
      sampleId: "d5_recommendation_traversal",
      schemaId: "d5-social",
      datasetId: "D5",
      queryId: "T10",
      expectedOutcome: "conforms",
      generatedModulePath: "examples/schema/generated-d5-social/index.ts",
      loadSchema: loadD5SocialSchema,
      createConnectors: createD5SocialConnectors,
      input: loadVersionedTaskInput("T10"),
    },
    {
      suiteId: BOUNDED_SUITE_ID,
      sampleId: "hospital_find_first",
      schemaId: "hospital",
      datasetId: "D3",
      queryId: "T5",
      expectedOutcome: "conforms",
      generatedModulePath: "examples/schema/generated-hospital/index.ts",
      loadSchema: loadHospitalSchema,
      createConnectors: createHospitalConnectors,
      input: loadVersionedTaskInput("T5"),
    },
    {
      suiteId: BOUNDED_SUITE_ID,
      sampleId: "invalid_select_include_conflict",
      schemaId: "social-app",
      datasetId: "D1",
      queryId: "N1",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated/index.ts",
      loadSchema: loadSocialSchema,
      createConnectors: createSocialConnectors,
      input: loadVersionedTaskInput("N1"),
    },
    {
      suiteId: BOUNDED_SUITE_ID,
      sampleId: "invalid_cross_source_select_field",
      schemaId: "social-app",
      datasetId: "D1",
      queryId: "N2",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated/index.ts",
      loadSchema: loadSocialSchema,
      createConnectors: createSocialConnectors,
      input: loadVersionedTaskInput("N2"),
    },
    {
      suiteId: BOUNDED_SUITE_ID,
      sampleId: "invalid_cross_source_where_shape",
      schemaId: "social-app",
      datasetId: "D1",
      queryId: "N3",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated/index.ts",
      loadSchema: loadSocialSchema,
      createConnectors: createSocialConnectors,
      input: loadVersionedTaskInput("N3"),
    },
    {
      suiteId: BOUNDED_SUITE_ID,
      sampleId: "invalid_find_unique_multi_field",
      schemaId: "social-app",
      datasetId: "D1",
      queryId: "N4",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated/index.ts",
      loadSchema: loadSocialSchema,
      createConnectors: createSocialConnectors,
      input: loadVersionedTaskInput("N4"),
    },
    {
      suiteId: BOUNDED_SUITE_ID,
      sampleId: "invalid_d5_select_include_conflict",
      schemaId: "d5-social",
      datasetId: "D5",
      queryId: "N5",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated-d5-social/index.ts",
      loadSchema: loadD5SocialSchema,
      createConnectors: createD5SocialConnectors,
      input: loadVersionedTaskInput("N5"),
    },
    {
      suiteId: BOUNDED_SUITE_ID,
      sampleId: "invalid_d5_embedded_select_field",
      schemaId: "d5-social",
      datasetId: "D5",
      queryId: "N6",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated-d5-social/index.ts",
      loadSchema: loadD5SocialSchema,
      createConnectors: createD5SocialConnectors,
      input: loadVersionedTaskInput("N6"),
    },
    {
      suiteId: BOUNDED_SUITE_ID,
      sampleId: "invalid_d5_where_shape",
      schemaId: "d5-social",
      datasetId: "D5",
      queryId: "N7",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated-d5-social/index.ts",
      loadSchema: loadD5SocialSchema,
      createConnectors: createD5SocialConnectors,
      input: loadVersionedTaskInput("N7"),
    },
    {
      suiteId: BOUNDED_SUITE_ID,
      sampleId: "invalid_d5_find_unique_multi_field",
      schemaId: "d5-social",
      datasetId: "D5",
      queryId: "N8",
      expectedOutcome: "rejects",
      generatedModulePath: "examples/schema/generated-d5-social/index.ts",
      loadSchema: loadD5SocialSchema,
      createConnectors: createD5SocialConnectors,
      input: loadVersionedTaskInput("N8"),
    },
  ];
}

function parseCliOptions(argv: string[]): CliOptions {
  const options: CliOptions = {
    json: false,
    seed: 0,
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
      case "--seed":
        options.seed = parseInteger(flag, rawValue);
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

function parseInteger(flag: string, rawValue: string): number {
  const value = Number.parseInt(rawValue, 10);
  if (!Number.isInteger(value)) {
    throw new Error(`Argument "${flag}" harus berupa integer.`);
  }

  return value;
}

export function renderSummary(
  records: ValidationRecord[],
  outputPath?: string | undefined,
): string {
  const passed = records.filter((record) => record.pass).length;
  const lines = [
    `Bounded validation suite: ${passed}/${records.length} samples passed.`,
  ];

  for (const record of records) {
    lines.push(
      `${record.pass ? "PASS" : "FAIL"} ${record.sampleId} ` +
        `[expected=${record.expectedOutcome} actual=${record.actualOutcome}] ` +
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

function formatFailureKind(
  error: unknown,
): string {
  if (error instanceof ReferenceShapeError) {
    return `${error.name}: ${error.message}`;
  }

  if (isErrorWithCode(error)) {
    return `${error.name}: ${error.code}`;
  }

  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }

  return String(error);
}

function isErrorWithCode(
  value: unknown,
): value is QueryPlannerError | RuntimeExecutionError {
  return value instanceof Error && "code" in value;
}

function collectProviderSet(schema: NormalizedSchemaGraph): string[] {
  return Array.from(
    new Set(
      Object.values(schema.datasources)
        .map((datasource) => datasource.providerKind)
        .sort(),
    ),
  );
}

function loadNormalizedSchema(relativePath: string): NormalizedSchemaGraph {
  const source = readFileSync(resolve(process.cwd(), relativePath), "utf8");
  const result = normalizeSchema(parseSchema(source));

  if (!result.ok) {
    throw new Error(`Schema "${relativePath}" gagal dinormalisasi.`);
  }

  return result.schema;
}

function loadSocialSchema(): NormalizedSchemaGraph {
  return loadNormalizedSchema("examples/schema/social-app.umap");
}

function loadHospitalSchema(): NormalizedSchemaGraph {
  return loadNormalizedSchema("examples/schema/hospital.umap");
}

function loadD5SocialSchema(): NormalizedSchemaGraph {
  return loadNormalizedSchema("examples/schema/d5-social.umap");
}

function createSocialConnectors(): ConnectorRegistry {
  const rows = buildStaticSocialRows();

  return {
    appSql: new MemoryConnector({
      providerKind: "sql",
      rowsByModel: {
        User: rows.users,
      },
    }),
    socialGraph: new MemoryConnector({
      providerKind: "neo4j",
      rowsByModel: {
        Profile: rows.profiles,
      },
    }),
    sessionStore: new MemoryConnector({
      providerKind: "mongodb",
      rowsByModel: {
        Session: rows.sessions,
      },
    }),
  };
}

function createD5SocialConnectors(): ConnectorRegistry {
  const rows = buildStaticD5SocialRows();

  return {
    d5SocialSql: new MemoryConnector({
      providerKind: "sql",
      rowsByModel: {
        Person: rows.persons,
      },
    }),
    d5SocialGraph: new MemoryConnector({
      providerKind: "neo4j",
      rowsByModel: {
        PersonGraphProfile: rows.graphProfiles,
        FriendRecommendation: rows.recommendations,
      },
    }),
    d5SocialDocs: new MemoryConnector({
      providerKind: "mongodb",
      rowsByModel: {
        PersonActivityBundle: rows.activityBundles,
      },
    }),
  };
}

function createHospitalConnectors(): ConnectorRegistry {
  const rows = buildStaticHospitalRows();

  return {
    hospitalSql: new MemoryConnector({
      providerKind: "sql",
      rowsByModel: {
        HeroSlide: rows.heroSlides,
      },
    }),
  };
}

if (import.meta.main) {
  await main();
}
