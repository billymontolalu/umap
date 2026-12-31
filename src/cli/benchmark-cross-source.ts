import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  buildQueryPlan,
  createQueryExecutionTrace,
  executePlannedQuery,
  MemoryConnector,
  normalizeSchema,
  parseSchema,
} from "../index.ts";
import type {
  Connector,
  ConnectorReadPlan,
  ConnectorRegistry,
  NormalizedSchemaGraph,
  QueryExecutionContext,
  QueryExecutionTrace,
  QueryFetchTraceEvent,
  QueryRelationStitchTraceEvent,
} from "../index.ts";

export interface BenchmarkCliOptions {
  iterations: number;
  warmup: number;
  sessionsPerUser: number;
  profileEvery: number;
  scenarioSizes: number[];
  json: boolean;
}

interface ScenarioRows {
  users: Record<string, unknown>[];
  profiles: Record<string, unknown>[];
  sessions: Record<string, unknown>[];
}

interface ConnectorReadMetric {
  datasourceName: string;
  kind: ConnectorReadPlan["kind"];
  modelName: string;
  relationPath?: string | undefined;
  rowsReturned: number;
  durationMs: number;
  joinSize?: number | undefined;
}

export interface BenchmarkRunSummary {
  resultCount: number;
  totalDurationMs: number;
  connectorDurationMs: number;
  executorOverheadMs: number;
  rootFetchCount: number;
  relationFetchCount: number;
  relationBatchReads: Array<{
    path: string;
    rowsReturned: number;
    joinSize: number;
  }>;
  stitchEvents: Array<{
    path: string;
    parentRows: number;
    childRows: number;
  }>;
}

export interface ScenarioSummary {
  scenario: {
    userCount: number;
    sessionsPerUser: number;
    profileEvery: number;
    iterations: number;
    warmup: number;
  };
  resultCount: number;
  timingsMs: {
    total: DistributionSummary;
    connector: DistributionSummary;
    executorOverhead: DistributionSummary;
  };
  readCalls: {
    totalPerRun: number;
    rootPerRun: number;
    relationPerRun: number;
  };
  relationBatchReads: Array<{
    path: string;
    callsPerRun: number;
    rowsReturnedPerRun: number;
    joinSizePerRun: number;
  }>;
  stitchEvents: Array<{
    path: string;
    parentRowsPerRun: number;
    childRowsPerRun: number;
  }>;
}

interface DistributionSummary {
  min: number;
  avg: number;
  p50: number;
  p95: number;
  max: number;
}

export const DEFAULT_OPTIONS: BenchmarkCliOptions = {
  iterations: 8,
  warmup: 2,
  sessionsPerUser: 3,
  profileEvery: 2,
  scenarioSizes: [250, 1_000, 5_000],
  json: false,
};

const QUERY_ARGS = {
  orderBy: {
    id: "asc",
  },
  select: {
    id: true,
    email: true,
    profile: {
      select: {
        bio: true,
      },
    },
    sessions: {
      select: {
        id: true,
        device: true,
      },
    },
  },
} as const;

async function main() {
  const options = parseCliOptions(process.argv.slice(2));
  const summaries = await runBenchmarkScenarios(options);

  if (options.json) {
    console.log(JSON.stringify(summaries, null, 2));
    return;
  }

  console.log(renderScenarioSummaries(summaries));
}

export function parseCliOptions(argv: string[]): BenchmarkCliOptions {
  const options: BenchmarkCliOptions = {
    ...DEFAULT_OPTIONS,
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
      case "--iterations":
        options.iterations = parsePositiveInteger(flag, rawValue);
        break;
      case "--warmup":
        options.warmup = parseNonNegativeInteger(flag, rawValue);
        break;
      case "--sessions-per-user":
        options.sessionsPerUser = parsePositiveInteger(flag, rawValue);
        break;
      case "--profile-every":
        options.profileEvery = parsePositiveInteger(flag, rawValue);
        break;
      case "--scenarios":
        options.scenarioSizes = rawValue
          .split(",")
          .map((value) => parsePositiveInteger(flag, value.trim()));
        break;
      default:
        throw new Error(`Argument "${flag}" tidak dikenal.`);
    }
  }

  if (options.iterations < 1) {
    throw new Error("--iterations minimal 1.");
  }

  return options;
}

function parsePositiveInteger(flag: string, rawValue: string): number {
  const value = Number.parseInt(rawValue, 10);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`Argument "${flag}" harus integer positif.`);
  }

  return value;
}

function parseNonNegativeInteger(flag: string, rawValue: string): number {
  const value = Number.parseInt(rawValue, 10);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`Argument "${flag}" harus integer >= 0.`);
  }

  return value;
}

export function loadSocialSchema(): NormalizedSchemaGraph {
  const source = readFileSync(
    resolve(process.cwd(), "examples/schema/social-app.umap"),
    "utf8",
  );
  const result = normalizeSchema(parseSchema(source));

  if (!result.ok) {
    throw new Error("Schema social-app.umap gagal dinormalisasi.");
  }

  return result.schema;
}

export async function runBenchmarkScenarios(
  options: BenchmarkCliOptions,
): Promise<ScenarioSummary[]> {
  const schema = loadSocialSchema();
  const summaries: ScenarioSummary[] = [];

  for (const userCount of options.scenarioSizes) {
    const { summary } = await runScenarioDetailed(schema, {
      userCount,
      sessionsPerUser: options.sessionsPerUser,
      profileEvery: options.profileEvery,
      iterations: options.iterations,
      warmup: options.warmup,
    });
    summaries.push(summary);
  }

  return summaries;
}

export async function runScenarioDetailed(
  schema: NormalizedSchemaGraph,
  input: {
    userCount: number;
    sessionsPerUser: number;
    profileEvery: number;
    iterations: number;
    warmup: number;
  },
): Promise<{
  summary: ScenarioSummary;
  measuredRuns: BenchmarkRunSummary[];
}> {
  const rows = buildScenarioRows(
    input.userCount,
    input.sessionsPerUser,
    input.profileEvery,
  );
  const plan = buildQueryPlan(schema, {
    modelName: "User",
    action: "findMany",
    args: QUERY_ARGS,
  });

  const measuredRuns: BenchmarkRunSummary[] = [];

  for (let index = 0; index < input.warmup + input.iterations; index += 1) {
    const harness = createScenarioHarness(rows);
    const trace = createQueryExecutionTrace(plan);
    const startedAt = performance.now();
    const result = await executePlannedQuery(schema, harness.registry, plan, {
      trace,
    });
    const totalDurationMs = performance.now() - startedAt;

    if (!Array.isArray(result)) {
      throw new Error("Benchmark root query harus mengembalikan array.");
    }

    const summary = summarizeRun(
      totalDurationMs,
      harness.connectors.flatMap((connector) => connector.metrics),
      trace,
      result.length,
    );

    if (summary.resultCount !== input.userCount) {
      throw new Error(
        `Hasil query tidak sesuai. Expected ${input.userCount}, got ${summary.resultCount}.`,
      );
    }

    if (index >= input.warmup) {
      measuredRuns.push(summary);
    }
  }

  return {
    summary: summarizeScenario(input, measuredRuns),
    measuredRuns,
  };
}

function buildScenarioRows(
  userCount: number,
  sessionsPerUser: number,
  profileEvery: number,
): ScenarioRows {
  const users: Record<string, unknown>[] = [];
  const profiles: Record<string, unknown>[] = [];
  const sessions: Record<string, unknown>[] = [];

  for (let userId = 1; userId <= userCount; userId += 1) {
    users.push({
      id: userId,
      email: `user${userId}@umap.dev`,
      fullName: `User ${userId}`,
    });

    if (userId % profileEvery === 0) {
      profiles.push({
        id: `profile_${userId}`,
        userId,
        bio: `Bio ${userId}`,
        skills: ["typescript", "graph"],
      });
    }

    for (let sessionNumber = 1; sessionNumber <= sessionsPerUser; sessionNumber += 1) {
      sessions.push({
        id: `session_${userId}_${sessionNumber}`,
        userId,
        device: `device_${sessionNumber}`,
        expiresAt: new Date(Date.UTC(2026, 2, sessionNumber)),
      });
    }
  }

  return {
    users,
    profiles,
    sessions,
  };
}

function createScenarioHarness(rows: ScenarioRows): {
  registry: ConnectorRegistry;
  connectors: InstrumentedConnector[];
} {
  const appSql = new InstrumentedConnector(
    "appSql",
    new MemoryConnector({
      providerKind: "sql",
      rowsByModel: {
        User: rows.users,
      },
    }),
  );
  const socialGraph = new InstrumentedConnector(
    "socialGraph",
    new MemoryConnector({
      providerKind: "neo4j",
      rowsByModel: {
        Profile: rows.profiles,
      },
    }),
  );
  const sessionStore = new InstrumentedConnector(
    "sessionStore",
    new MemoryConnector({
      providerKind: "mongodb",
      rowsByModel: {
        Session: rows.sessions,
      },
    }),
  );

  return {
    registry: {
      appSql,
      socialGraph,
      sessionStore,
    },
    connectors: [appSql, socialGraph, sessionStore],
  };
}

function summarizeRun(
  totalDurationMs: number,
  connectorMetrics: ConnectorReadMetric[],
  trace: QueryExecutionTrace,
  resultCount: number,
): BenchmarkRunSummary {
  const connectorDurationMs = connectorMetrics.reduce(
    (sum, metric) => sum + metric.durationMs,
    0,
  );
  const fetchEvents = trace.events.filter(
    (event): event is QueryFetchTraceEvent => event.kind === "fetch",
  );
  const stitchEvents = trace.events.filter(
    (event): event is QueryRelationStitchTraceEvent => event.kind === "stitch_relation",
  );

  return {
    resultCount,
    totalDurationMs,
    connectorDurationMs,
    executorOverheadMs: Math.max(totalDurationMs - connectorDurationMs, 0),
    rootFetchCount: fetchEvents.filter((event) => event.fetchKind === "root").length,
    relationFetchCount: fetchEvents.filter((event) => event.fetchKind === "relation").length,
    relationBatchReads: fetchEvents
      .filter((event) => event.fetchKind === "relation" && event.executed && event.join)
      .map((event) => ({
        path: event.path.join("."),
        rowsReturned: event.rowCount,
        joinSize: event.join?.values.length ?? 0,
      })),
    stitchEvents: stitchEvents.map((event) => ({
      path: event.path.join("."),
      parentRows: event.parentRowCount,
      childRows: event.childRowCount,
    })),
  };
}

function summarizeScenario(
  input: {
    userCount: number;
    sessionsPerUser: number;
    profileEvery: number;
    iterations: number;
    warmup: number;
  },
  runs: BenchmarkRunSummary[],
): ScenarioSummary {
  const relationBatchReads = summarizeRelationBatchReads(runs);
  const stitchEvents = summarizeStitchEvents(runs);

  return {
    scenario: {
      userCount: input.userCount,
      sessionsPerUser: input.sessionsPerUser,
      profileEvery: input.profileEvery,
      iterations: input.iterations,
      warmup: input.warmup,
    },
    resultCount: runs[0]?.resultCount ?? 0,
    timingsMs: {
      total: summarizeDistribution(runs.map((run) => run.totalDurationMs)),
      connector: summarizeDistribution(runs.map((run) => run.connectorDurationMs)),
      executorOverhead: summarizeDistribution(runs.map((run) => run.executorOverheadMs)),
    },
    readCalls: {
      totalPerRun: average(runs.map((run) => run.rootFetchCount + run.relationFetchCount)),
      rootPerRun: average(runs.map((run) => run.rootFetchCount)),
      relationPerRun: average(runs.map((run) => run.relationFetchCount)),
    },
    relationBatchReads,
    stitchEvents,
  };
}

function summarizeRelationBatchReads(
  runs: BenchmarkRunSummary[],
): ScenarioSummary["relationBatchReads"] {
  const bucket = new Map<
    string,
    Array<{ callsPerRun: number; rowsReturnedPerRun: number; joinSizePerRun: number }>
  >();

  for (const run of runs) {
    for (const entry of run.relationBatchReads) {
      const items = bucket.get(entry.path);
      const value = {
        callsPerRun: 1,
        rowsReturnedPerRun: entry.rowsReturned,
        joinSizePerRun: entry.joinSize,
      };
      if (items) {
        items.push(value);
      } else {
        bucket.set(entry.path, [value]);
      }
    }
  }

  return [...bucket.entries()].map(([path, entries]) => ({
    path,
    callsPerRun: average(entries.map((entry) => entry.callsPerRun)),
    rowsReturnedPerRun: average(entries.map((entry) => entry.rowsReturnedPerRun)),
    joinSizePerRun: average(entries.map((entry) => entry.joinSizePerRun)),
  }));
}

function summarizeStitchEvents(
  runs: BenchmarkRunSummary[],
): ScenarioSummary["stitchEvents"] {
  const bucket = new Map<
    string,
    Array<{ parentRowsPerRun: number; childRowsPerRun: number }>
  >();

  for (const run of runs) {
    for (const entry of run.stitchEvents) {
      const items = bucket.get(entry.path);
      const value = {
        parentRowsPerRun: entry.parentRows,
        childRowsPerRun: entry.childRows,
      };
      if (items) {
        items.push(value);
      } else {
        bucket.set(entry.path, [value]);
      }
    }
  }

  return [...bucket.entries()].map(([path, entries]) => ({
    path,
    parentRowsPerRun: average(entries.map((entry) => entry.parentRowsPerRun)),
    childRowsPerRun: average(entries.map((entry) => entry.childRowsPerRun)),
  }));
}

function summarizeDistribution(values: number[]): DistributionSummary {
  if (values.length === 0) {
    return {
      min: 0,
      avg: 0,
      p50: 0,
      p95: 0,
      max: 0,
    };
  }

  const sorted = [...values].sort((left, right) => left - right);

  return {
    min: roundNumber(sorted[0] ?? 0),
    avg: roundNumber(average(sorted)),
    p50: roundNumber(percentile(sorted, 0.5)),
    p95: roundNumber(percentile(sorted, 0.95)),
    max: roundNumber(sorted[sorted.length - 1] ?? 0),
  };
}

function percentile(sortedValues: number[], ratio: number): number {
  if (sortedValues.length === 0) {
    return 0;
  }

  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil(sortedValues.length * ratio) - 1),
  );
  return sortedValues[index] ?? 0;
}

function average(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }

  return roundNumber(values.reduce((sum, value) => sum + value, 0) / values.length);
}

export function renderScenarioSummaries(summaries: ScenarioSummary[]): string {
  const lines: string[] = [
    "Cross-source relation batching benchmark",
    "Schema: examples/schema/social-app.umap",
    "Query: User.findMany(orderBy: id asc, select: id/email/profile.bio/sessions.id/device)",
  ];

  for (const summary of summaries) {
    lines.push("");
    lines.push(
      `Scenario users=${summary.scenario.userCount} sessionsPerUser=${summary.scenario.sessionsPerUser} profileEvery=${summary.scenario.profileEvery}`,
    );
    lines.push(
      `  runs=${summary.scenario.iterations} warmup=${summary.scenario.warmup} resultRows=${summary.resultCount}`,
    );
    lines.push(
      `  total ms: avg=${formatNumber(summary.timingsMs.total.avg)} p50=${formatNumber(summary.timingsMs.total.p50)} p95=${formatNumber(summary.timingsMs.total.p95)} min=${formatNumber(summary.timingsMs.total.min)} max=${formatNumber(summary.timingsMs.total.max)}`,
    );
    lines.push(
      `  connector ms: avg=${formatNumber(summary.timingsMs.connector.avg)} p95=${formatNumber(summary.timingsMs.connector.p95)}`,
    );
    lines.push(
      `  executor overhead ms: avg=${formatNumber(summary.timingsMs.executorOverhead.avg)} p95=${formatNumber(summary.timingsMs.executorOverhead.p95)}`,
    );
    lines.push(
      `  read calls per run: total=${formatNumber(summary.readCalls.totalPerRun)} root=${formatNumber(summary.readCalls.rootPerRun)} relation=${formatNumber(summary.readCalls.relationPerRun)}`,
    );

    for (const relation of summary.relationBatchReads) {
      lines.push(
        `  relation batch ${relation.path}: calls=${formatNumber(relation.callsPerRun)} joinSize=${formatNumber(relation.joinSizePerRun)} rows=${formatNumber(relation.rowsReturnedPerRun)}`,
      );
    }

    for (const stitch of summary.stitchEvents) {
      lines.push(
        `  stitch ${stitch.path}: parentRows=${formatNumber(stitch.parentRowsPerRun)} childRows=${formatNumber(stitch.childRowsPerRun)}`,
      );
    }
  }

  return lines.join("\n");
}

function roundNumber(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(3);
}

class InstrumentedConnector implements Connector {
  readonly providerKind: Connector["providerKind"];
  readonly capabilities: Connector["capabilities"];
  readonly metrics: ConnectorReadMetric[] = [];

  constructor(
    private readonly datasourceName: string,
    private readonly inner: Connector,
  ) {
    this.providerKind = inner.providerKind;
    this.capabilities = inner.capabilities;
  }

  async executeRead(
    plan: ConnectorReadPlan,
    ctx: QueryExecutionContext,
  ): Promise<Record<string, unknown>[]> {
    const startedAt = performance.now();
    const rows = await this.inner.executeRead(plan, ctx);
    const durationMs = performance.now() - startedAt;

    this.metrics.push({
      datasourceName: this.datasourceName,
      kind: plan.kind,
      modelName: plan.modelName,
      relationPath:
        plan.kind === "relation"
          ? `${plan.parentModelName}.${plan.relationFieldName}`
          : undefined,
      rowsReturned: rows.length,
      durationMs,
      joinSize: plan.kind === "relation" ? plan.join.values.length : undefined,
    });

    return rows;
  }
}

if (import.meta.main) {
  void main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    process.exitCode = 1;
  });
}
