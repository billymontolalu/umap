import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import {
  MongoConnector,
  Neo4jConnector,
  normalizeSchema,
  parseSchema,
  SQLConnector,
} from "../../src/index.ts";
import type {
  ConnectorRow,
  NormalizedSchemaGraph,
  QueryExecutionContext,
} from "../../src/index.ts";
import { prepareRunArtifacts } from "./run-artifacts.ts";

interface CliOptions {
  out?: string | undefined;
  json: boolean;
  label?: string | undefined;
  runId?: string | undefined;
  sampleId?: string | undefined;
}

export const SCALAR_DIFFERENTIAL_SUITE_ID = "scalar-differential-v1";

export interface ScalarDifferentialRecord {
  suiteId: string;
  sampleId: string;
  providerKind: "sql" | "mongodb" | "neo4j";
  scalarType: "Decimal";
  expectedNormalizedValue: string;
  actualNormalizedValue: string | null;
  pass: boolean;
  durationMs: number;
  failureKind: string | null;
}

interface ScalarDifferentialCase {
  sampleId: string;
  providerKind: ScalarDifferentialRecord["providerKind"];
  execute: (schema: NormalizedSchemaGraph) => Promise<ConnectorRow[]>;
  expectedNormalizedValue: string;
}

const scalarMappingSchemaSource = `
  datasource appSql {
    provider = "postgresql"
    url = env("APP_SQL_URL")
  }

  datasource appMongo {
    provider = "mongodb"
    url = env("APP_MONGO_URL")
  }

  datasource appGraph {
    provider = "neo4j"
    url = env("APP_GRAPH_URL")
  }

  model SqlInvoice {
    id Int @id
    amount Decimal

    @@source(appSql, kind: "table", name: "invoices", schema: "public")
  }

  model MongoPrice {
    id String @id @map("_id")
    amount Decimal

    @@source(appMongo, kind: "collection", name: "prices")
  }

  model GraphQuote {
    id String @id
    amount Decimal

    @@source(appGraph, kind: "node", name: "Quote")
  }
`;

async function main() {
  const options = parseCliOptions(process.argv.slice(2));
  const cases = buildScalarDifferentialCases();
  const selectedCases = options.sampleId
    ? cases.filter((sample) => sample.sampleId === options.sampleId)
    : cases;

  if (selectedCases.length === 0) {
    throw new Error(
      options.sampleId
        ? `Scalar differential sample "${options.sampleId}" tidak ditemukan.`
        : "Tidak ada scalar differential case yang tersedia.",
    );
  }

  const records: ScalarDifferentialRecord[] = [];
  let outputPath = options.out;

  if (options.runId) {
    const prepared = prepareRunArtifacts({
      runId: options.runId,
      label: options.label,
      suite: "validation",
      scriptName: "run-scalar-differential",
      argv: process.argv.slice(2),
      taskIds: [],
      datasetIds: ["D0"],
      schemaIds: ["scalar-mapping-v1"],
      sampleIds: selectedCases.map((sample) => sample.sampleId),
      seeds: [0],
    });
    outputPath = outputPath ?? resolve(prepared.rootDir, "scalar-differential.ndjson");
  }

  const schema = loadScalarMappingSchema();
  for (const sample of selectedCases) {
    records.push(await runScalarDifferentialCase(sample, schema));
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

  console.log(renderScalarDifferentialSummary(records, outputPath));
}

export function buildScalarDifferentialCases(): ScalarDifferentialCase[] {
  return [
    {
      sampleId: "sql_decimal_to_string",
      providerKind: "sql",
      expectedNormalizedValue: "10.25",
      execute: async (schema) => {
        const connector = new SQLConnector({
          schema,
          datasourceName: "appSql",
          client: new RecordingSQLClient([
            {
              id: 1,
              amount: new FakeDecimal("10.25"),
            },
          ]),
        });

        return connector.executeRead(
          {
            kind: "root",
            stepId: "root_fetch_sql_decimal",
            modelName: "SqlInvoice",
            source: schema.models.SqlInvoice.source,
            action: "findUnique",
            projection: ["id", "amount"],
            where: {
              id: 1,
            },
          },
          {
            stepId: "root_fetch_sql_decimal",
            path: ["SqlInvoice"],
          } satisfies QueryExecutionContext,
        );
      },
    },
    {
      sampleId: "mongo_decimal_to_string",
      providerKind: "mongodb",
      expectedNormalizedValue: "10.25",
      execute: async (schema) => {
        const connector = new MongoConnector({
          schema,
          datasourceName: "appMongo",
          client: new RecordingMongoClient([
            {
              _id: "price_1",
              amount: new FakeDecimal("10.25"),
            },
          ]),
          databaseName: "app",
        });

        return connector.executeRead(
          {
            kind: "root",
            stepId: "root_fetch_mongo_decimal",
            modelName: "MongoPrice",
            source: schema.models.MongoPrice.source,
            action: "findUnique",
            projection: ["id", "amount"],
            where: {
              id: "price_1",
            },
          },
          {
            stepId: "root_fetch_mongo_decimal",
            path: ["MongoPrice"],
          } satisfies QueryExecutionContext,
        );
      },
    },
    {
      sampleId: "neo4j_decimal_to_string",
      providerKind: "neo4j",
      expectedNormalizedValue: "10.25",
      execute: async (schema) => {
        const connector = new Neo4jConnector({
          schema,
          datasourceName: "appGraph",
          driver: new RecordingNeo4jDriver([
            {
              id: "quote_1",
              amount: new FakeDecimal("10.25"),
            },
          ]),
          database: "neo4j",
        });

        return connector.executeRead(
          {
            kind: "root",
            stepId: "root_fetch_graph_decimal",
            modelName: "GraphQuote",
            source: schema.models.GraphQuote.source,
            action: "findUnique",
            projection: ["id", "amount"],
            where: {
              id: "quote_1",
            },
          },
          {
            stepId: "root_fetch_graph_decimal",
            path: ["GraphQuote"],
          } satisfies QueryExecutionContext,
        );
      },
    },
  ];
}

export async function runScalarDifferentialCase(
  sample: ScalarDifferentialCase,
  schema: NormalizedSchemaGraph,
): Promise<ScalarDifferentialRecord> {
  const startedAt = performance.now();

  try {
    const rows = await sample.execute(schema);
    const actualNormalizedValue = extractAmount(rows[0]);
    const pass = actualNormalizedValue === sample.expectedNormalizedValue;

    return {
      suiteId: SCALAR_DIFFERENTIAL_SUITE_ID,
      sampleId: sample.sampleId,
      providerKind: sample.providerKind,
      scalarType: "Decimal",
      expectedNormalizedValue: sample.expectedNormalizedValue,
      actualNormalizedValue,
      pass,
      durationMs: performance.now() - startedAt,
      failureKind: pass
        ? null
        : `expected_${sample.expectedNormalizedValue}_but_got_${String(actualNormalizedValue)}`,
    };
  } catch (error) {
    return {
      suiteId: SCALAR_DIFFERENTIAL_SUITE_ID,
      sampleId: sample.sampleId,
      providerKind: sample.providerKind,
      scalarType: "Decimal",
      expectedNormalizedValue: sample.expectedNormalizedValue,
      actualNormalizedValue: null,
      pass: false,
      durationMs: performance.now() - startedAt,
      failureKind: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    };
  }
}

export function renderScalarDifferentialSummary(
  records: ScalarDifferentialRecord[],
  outputPath?: string | undefined,
): string {
  const passed = records.filter((record) => record.pass).length;
  const lines = [
    `Scalar differential suite: ${passed}/${records.length} samples passed.`,
  ];

  for (const record of records) {
    lines.push(
      `${record.pass ? "PASS" : "FAIL"} ${record.sampleId} ` +
        `[provider=${record.providerKind} actual=${String(record.actualNormalizedValue)}] ` +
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

function loadScalarMappingSchema(): NormalizedSchemaGraph {
  const result = normalizeSchema(parseSchema(scalarMappingSchemaSource));
  if (!result.ok) {
    throw new Error("Expected scalar mapping schema to normalize successfully.");
  }

  return result.schema;
}

export function loadScalarMappingSchemaForTest(): NormalizedSchemaGraph {
  return loadScalarMappingSchema();
}

function extractAmount(row: ConnectorRow | undefined): string | null {
  if (!row || typeof row !== "object" || row === null || Array.isArray(row)) {
    return null;
  }

  const amount = (row as Record<string, unknown>).amount;
  return typeof amount === "string" ? amount : null;
}

class FakeDecimal {
  constructor(private readonly value: string) {}

  toString(): string {
    return this.value;
  }
}

class RecordingSQLClient {
  constructor(private readonly rows: ConnectorRow[]) {}

  async unsafe<T = unknown>(): Promise<T> {
    return this.rows as T;
  }
}

class RecordingMongoClient {
  constructor(private readonly rows: ConnectorRow[]) {}

  db() {
    const rows = this.rows;

    return {
      collection: () => ({
        find: () => ({
          async toArray(): Promise<ConnectorRow[]> {
            return rows;
          },
        }),
      }),
    };
  }
}

class RecordingNeo4jDriver {
  constructor(private readonly rows: ConnectorRow[]) {}

  session() {
    return {
      run: async () => ({
        records: this.rows.map((row) => ({
          toObject: () => row,
        })),
      }),
      close: async () => {},
    };
  }
}

if (import.meta.main) {
  await main();
}
