import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import {
  DEFAULT_OPTIONS,
  loadSocialSchema,
  renderScenarioSummaries,
  runScenarioDetailed,
} from "../../src/cli/benchmark-cross-source.ts";
import type {
  BenchmarkCliOptions,
  BenchmarkRunSummary,
  ScenarioSummary,
} from "../../src/cli/benchmark-cross-source.ts";
import {
  DEFAULT_D5_OPTIONS,
  loadD5SocialSchema,
  renderD5ScenarioSummaries,
  runD5ScenarioDetailed,
} from "../../src/cli/benchmark-d5-social.ts";
import type {
  D5BenchmarkCliOptions,
  D5BenchmarkRunSummary,
  D5ScenarioSummary,
} from "../../src/cli/benchmark-d5-social.ts";
import { prepareRunArtifacts } from "./run-artifacts.ts";

type BenchmarkWorkloadId = "W2" | "W6";

interface CliOptions extends BenchmarkCliOptions {
  workload: BenchmarkWorkloadId;
  workloads: BenchmarkWorkloadId[];
  postsPerPerson: number;
  out?: string | undefined;
  label?: string | undefined;
  runId?: string | undefined;
}

export interface BenchmarkRecord {
  workloadId: BenchmarkWorkloadId;
  scenarioId: string;
  iteration: number;
  seed: number;
  resultCount: number;
  totalDurationMs: number;
  connectorDurationMs: number;
  executorOverheadMs: number;
  rootFetchCount: number;
  relationFetchCount: number;
  relationBatchReads: BenchmarkRunSummary["relationBatchReads"];
  stitchEvents: BenchmarkRunSummary["stitchEvents"];
}

async function main() {
  const options = parseCliOptions(process.argv.slice(2));
  const { summaries, records } = await runBenchmarkSuite(options);
  let outputPath = options.out;

  if (options.runId) {
    const datasetIds = Array.from(
      new Set(options.workloads.map((workload) => (workload === "W6" ? "D5" : "D1"))),
    );
    const schemaIds = Array.from(
      new Set(
        options.workloads.map((workload) =>
          workload === "W6" ? "d5-social" : "social-app",
        ),
      ),
    );
    const prepared = prepareRunArtifacts({
      runId: options.runId,
      label: options.label,
      suite: "benchmark",
      scriptName: "run-benchmark-suite",
      argv: process.argv.slice(2),
      taskIds: [],
      datasetIds,
      schemaIds,
      sampleIds: summaries.map((summary) => buildScenarioId(summary)),
      seeds: [0],
    });
    outputPath = outputPath ?? prepared.benchmarkPath;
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
    console.log(
      JSON.stringify(
        {
          summaries,
          records,
        },
        null,
        2,
      ),
    );
    return;
  }

  const hasW2 = records.some((record) => record.workloadId === "W2");
  const hasW6 = records.some((record) => record.workloadId === "W6");
  const lines: string[] = [];

  if (hasW2) {
    lines.push(
      renderScenarioSummaries(
        summaries.filter(
          (summary): summary is ScenarioSummary => "userCount" in summary.scenario,
        ),
      ),
    );
  }

  if (hasW6) {
    if (lines.length > 0) {
      lines.push("");
    }
    lines.push(
      renderD5ScenarioSummaries(
        summaries.filter(
          (summary): summary is D5ScenarioSummary => "personCount" in summary.scenario,
        ),
      ),
    );
  }
  if (outputPath) {
    lines.push("");
    lines.push(`NDJSON ditulis ke ${outputPath}`);
  }
  console.log(lines.join("\n"));
}

export async function runBenchmarkSuite(
  options: BenchmarkCliOptions & {
    workload?: BenchmarkWorkloadId;
    workloads?: BenchmarkWorkloadId[];
    postsPerPerson?: number;
  },
): Promise<{
  summaries: Array<ScenarioSummary | D5ScenarioSummary>;
  records: BenchmarkRecord[];
}> {
  const workloads =
    options.workloads && options.workloads.length > 0
      ? options.workloads
      : [options.workload ?? "W2"];
  const summaries: Array<ScenarioSummary | D5ScenarioSummary> = [];
  const records: BenchmarkRecord[] = [];

  for (const workload of workloads) {
    if (workload === "W6") {
      const schema = loadD5SocialSchema();
      const postsPerPerson = options.postsPerPerson ?? DEFAULT_D5_OPTIONS.postsPerPerson;

      for (const personCount of options.scenarioSizes) {
        const { summary, measuredRuns } = await runD5ScenarioDetailed(schema, {
          personCount,
          postsPerPerson,
          profileEvery: options.profileEvery,
          iterations: options.iterations,
          warmup: options.warmup,
        });
        summaries.push(summary);

        measuredRuns.forEach((run, index) => {
          records.push(buildBenchmarkRecord("W6", summary, run, index + 1));
        });
      }
      continue;
    }

    const schema = loadSocialSchema();

    for (const userCount of options.scenarioSizes) {
      const { summary, measuredRuns } = await runScenarioDetailed(schema, {
        userCount,
        sessionsPerUser: options.sessionsPerUser,
        profileEvery: options.profileEvery,
        iterations: options.iterations,
        warmup: options.warmup,
      });
      summaries.push(summary);

      measuredRuns.forEach((run, index) => {
        records.push(buildBenchmarkRecord("W2", summary, run, index + 1));
      });
    }
  }

  return {
    summaries,
    records,
  };
}

function buildBenchmarkRecord(
  workloadId: BenchmarkWorkloadId,
  summary: ScenarioSummary | D5ScenarioSummary,
  run: BenchmarkRunSummary | D5BenchmarkRunSummary,
  iteration: number,
): BenchmarkRecord {
  return {
    workloadId,
    scenarioId: buildScenarioId(summary),
    iteration,
    seed: 0,
    resultCount: run.resultCount,
    totalDurationMs: run.totalDurationMs,
    connectorDurationMs: run.connectorDurationMs,
    executorOverheadMs: run.executorOverheadMs,
    rootFetchCount: run.rootFetchCount,
    relationFetchCount: run.relationFetchCount,
    relationBatchReads: run.relationBatchReads,
    stitchEvents: run.stitchEvents,
  };
}

export function buildScenarioId(summary: ScenarioSummary | D5ScenarioSummary): string {
  if ("userCount" in summary.scenario) {
    return [
      `users_${summary.scenario.userCount}`,
      `sessions_${summary.scenario.sessionsPerUser}`,
      `profileEvery_${summary.scenario.profileEvery}`,
    ].join("__");
  }

  return [
    `persons_${summary.scenario.personCount}`,
    `posts_${summary.scenario.postsPerPerson}`,
    `profileEvery_${summary.scenario.profileEvery}`,
  ].join("__");
}

function parseCliOptions(argv: string[]): CliOptions {
  const base = {
    ...DEFAULT_OPTIONS,
    workload: "W2",
    workloads: ["W2"] as BenchmarkWorkloadId[],
    postsPerPerson: DEFAULT_D5_OPTIONS.postsPerPerson,
    out: undefined,
    label: undefined,
    runId: undefined,
  } satisfies CliOptions;
  const options: CliOptions = { ...base };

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
      case "--workload":
        if (rawValue !== "W2" && rawValue !== "W6") {
          throw new Error(`Argument "${flag}" harus W2 atau W6.`);
        }
        options.workload = rawValue;
        options.workloads = [rawValue];
        break;
      case "--workloads":
        options.workloads = rawValue.split(",").map((value) => {
          const normalized = value.trim();
          if (normalized !== "W2" && normalized !== "W6") {
            throw new Error(`Argument "${flag}" harus berisi W2 atau W6.`);
          }
          return normalized;
        });
        options.workload = options.workloads[0] ?? "W2";
        break;
      case "--label":
        options.label = rawValue;
        break;
      case "--run-id":
        options.runId = rawValue;
        break;
      case "--iterations":
        options.iterations = parseInteger(flag, rawValue, 1);
        break;
      case "--warmup":
        options.warmup = parseInteger(flag, rawValue, 0);
        break;
      case "--sessions-per-user":
        options.sessionsPerUser = parseInteger(flag, rawValue, 1);
        break;
      case "--profile-every":
        options.profileEvery = parseInteger(flag, rawValue, 1);
        break;
      case "--posts-per-person":
        options.postsPerPerson = parseInteger(flag, rawValue, 1);
        break;
      case "--scenarios":
        options.scenarioSizes = rawValue
          .split(",")
          .map((value) => parseInteger(flag, value.trim(), 1));
        break;
      default:
        throw new Error(`Argument "${flag}" tidak dikenal.`);
    }
  }

  return options;
}

function parseInteger(flag: string, rawValue: string, minimum: number): number {
  const value = Number.parseInt(rawValue, 10);
  if (!Number.isInteger(value) || value < minimum) {
    throw new Error(`Argument "${flag}" harus integer >= ${minimum}.`);
  }

  return value;
}

if (import.meta.main) {
  await main();
}
