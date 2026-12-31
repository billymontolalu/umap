import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import {
  formatThrownUMapError,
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

export const NEGATIVE_SCALAR_SUITE_ID = "negative-scalar-validation-v1";
const EXPECTED_DIAGNOSTIC_CODE = "scalar_decimal_invalid_canonical_value";

export interface NegativeScalarValidationRecord {
  suiteId: string;
  sampleId: string;
  providerKind: "sql" | "mongodb" | "neo4j";
  scalarType: "Decimal";
  expectedOutcome: "rejects";
  actualOutcome: "rejects" | "accepts";
  expectedDiagnosticCode: string;
  actualDiagnosticCode: string | null;
  pass: boolean;
  durationMs: number;
  failureKind: string | null;
}

interface NegativeScalarCase {
  sampleId: string;
  providerKind: NegativeScalarValidationRecord["providerKind"];
  execute: (schema: NormalizedSchemaGraph) => Promise<ConnectorRow[]>;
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
  const cases = buildNegativeScalarCases();
  const selectedCases = options.sampleId
    ? cases.filter((sample) => sample.sampleId === options.sampleId)
    : cases;

  if (selectedCases.length === 0) {
    throw new Error(
      options.sampleId
        ? `Negative scalar sample "${options.sampleId}" tidak ditemukan.`
        : "Tidak ada negative scalar case yang tersedia.",
    );
  }

  const records: NegativeScalarValidationRecord[] = [];
  let outputPath = options.out;

  if (options.runId) {
    const prepared = prepareRunArtifacts({
      runId: options.runId,
      label: options.label,
      suite: "validation",
      scriptName: "run-negative-scalar-validation",
      argv: process.argv.slice(2),
      taskIds: [],
      datasetIds: ["D0"],
      schemaIds: ["scalar-mapping-v1"],
      sampleIds: selectedCases.map((sample) => sample.sampleId),
      seeds: [0],
    });
    outputPath =
      outputPath ?? resolve(prepared.rootDir, "negative-scalar-validation.ndjson");
  }

  const schema = loadScalarMappingSchema();
  for (const sample of selectedCases) {
    records.push(await runNegativeScalarCase(sample, schema));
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

  console.log(renderNegativeScalarSummary(records, outputPath));
}

export function buildNegativeScalarCases(): NegativeScalarCase[] {
  return [
    {
      sampleId: "sql_invalid_decimal_string",
      providerKind: "sql",
      execute: async (schema) => {
        const connector = new SQLConnector({
          schema,
          datasourceName: "appSql",
          client: new RecordingSQLClient([
            {
              id: 1,
              amount: "abc",
            },
          ]),
        });

        return executeInvoiceRead(schema, connector);
      },
    },
    {
      sampleId: "mongo_invalid_decimal_string",
      providerKind: "mongodb",
      execute: async (schema) => {
        const connector = new MongoConnector({
          schema,
          datasourceName: "appMongo",
          client: new RecordingMongoClient([
            {
              _id: "price_1",
              amount: "abc",
            },
          ]),
          databaseName: "app",
        });

        return executePriceRead(schema, connector);
      },
    },
    {
      sampleId: "neo4j_invalid_decimal_string",
      providerKind: "neo4j",
      execute: async (schema) => {
        const connector = new Neo4jConnector({
          schema,
          datasourceName: "appGraph",
          driver: new RecordingNeo4jDriver([
            {
              id: "quote_1",
              amount: "abc",
            },
          ]),
          database: "neo4j",
        });

        return executeQuoteRead(schema, connector);
      },
    },
    {
      sampleId: "sql_malformed_decimal_object",
      providerKind: "sql",
      execute: async (schema) => {
        const connector = new SQLConnector({
          schema,
          datasourceName: "appSql",
          client: new RecordingSQLClient([
            {
              id: 1,
              amount: {},
            },
          ]),
        });

        return executeInvoiceRead(schema, connector);
      },
    },
    {
      sampleId: "mongo_malformed_decimal_object",
      providerKind: "mongodb",
      execute: async (schema) => {
        const connector = new MongoConnector({
          schema,
          datasourceName: "appMongo",
          client: new RecordingMongoClient([
            {
              _id: "price_1",
              amount: {},
            },
          ]),
          databaseName: "app",
        });

        return executePriceRead(schema, connector);
      },
    },
    {
      sampleId: "neo4j_malformed_decimal_object",
      providerKind: "neo4j",
      execute: async (schema) => {
        const connector = new Neo4jConnector({
          schema,
          datasourceName: "appGraph",
          driver: new RecordingNeo4jDriver([
            {
              id: "quote_1",
              amount: {},
            },
          ]),
          database: "neo4j",
        });

        return executeQuoteRead(schema, connector);
      },
    },
  ];
}

export async function runNegativeScalarCase(
  sample: NegativeScalarCase,
  schema: NormalizedSchemaGraph,
): Promise<NegativeScalarValidationRecord> {
  const startedAt = performance.now();

  try {
    await sample.execute(schema);
    return {
      suiteId: NEGATIVE_SCALAR_SUITE_ID,
      sampleId: sample.sampleId,
      providerKind: sample.providerKind,
      scalarType: "Decimal",
      expectedOutcome: "rejects",
      actualOutcome: "accepts",
      expectedDiagnosticCode: EXPECTED_DIAGNOSTIC_CODE,
      actualDiagnosticCode: null,
      pass: false,
      durationMs: performance.now() - startedAt,
      failureKind: "expected_scalar_rejection_but_query_succeeded",
    };
  } catch (error) {
    const issue = formatThrownUMapError(error);
    const actualDiagnosticCode = issue?.code ?? null;
    const pass = actualDiagnosticCode === EXPECTED_DIAGNOSTIC_CODE;

    return {
      suiteId: NEGATIVE_SCALAR_SUITE_ID,
      sampleId: sample.sampleId,
      providerKind: sample.providerKind,
      scalarType: "Decimal",
      expectedOutcome: "rejects",
      actualOutcome: "rejects",
      expectedDiagnosticCode: EXPECTED_DIAGNOSTIC_CODE,
      actualDiagnosticCode,
      pass,
      durationMs: performance.now() - startedAt,
      failureKind: pass
        ? null
        : error instanceof Error
          ? `${error.name}: ${error.message}`
          : String(error),
    };
  }
}

export function renderNegativeScalarSummary(
  records: NegativeScalarValidationRecord[],
  outputPath?: string | undefined,
): string {
  const passed = records.filter((record) => record.pass).length;
  const lines = [
    `Negative scalar suite: ${passed}/${records.length} samples passed.`,
  ];

  for (const record of records) {
    lines.push(
      `${record.pass ? "PASS" : "FAIL"} ${record.sampleId} ` +
        `[provider=${record.providerKind} actual=${record.actualOutcome} code=${String(record.actualDiagnosticCode)}] ` +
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

export function loadNegativeScalarSchemaForTest(): NormalizedSchemaGraph {
  return loadScalarMappingSchema();
}

async function executeInvoiceRead(
  schema: NormalizedSchemaGraph,
  connector: SQLConnector,
): Promise<ConnectorRow[]> {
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
}

async function executePriceRead(
  schema: NormalizedSchemaGraph,
  connector: MongoConnector,
): Promise<ConnectorRow[]> {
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
}

async function executeQuoteRead(
  schema: NormalizedSchemaGraph,
  connector: Neo4jConnector,
): Promise<ConnectorRow[]> {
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
