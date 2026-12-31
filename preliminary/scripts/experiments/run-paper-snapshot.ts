import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  aggregateExperimentRun,
} from "./aggregate-paper-results.ts";

interface CliOptions {
  benchmarkIterations: number;
  benchmarkScenarios: number[];
  benchmarkWarmup: number;
  benchmarkWorkloads: Array<"W2" | "W6">;
  json: boolean;
  snapshotId: string;
  validationSeeds: number[];
}

interface SnapshotRunIds {
  schemaValidation: string;
  scalarDifferential: string;
  negativeScalarValidation: string;
  validation: string;
  benchmark: string;
  baseline: string;
}

interface PaperSnapshotSummary {
  snapshotId: string;
  createdAt: string;
  runIds: SnapshotRunIds;
  schemaValidation: {
    totalCases: number;
    passedCases: number;
    passRate: number;
  };
  scalarDifferential: {
    totalSamples: number;
    passedSamples: number;
    passRate: number;
    providers: Array<{
      providerKind: string;
      passRate: number;
    }>;
  };
  negativeScalarValidation: {
    totalCases: number;
    passedCases: number;
    passRate: number;
    providers: Array<{
      providerKind: string;
      passRate: number;
    }>;
  };
  validation: {
    totalSamples: number;
    passedSamples: number;
    passRate: number;
    typeWitnessPassRate: number;
    perTask: Array<{
      taskId: string;
      passRate: number;
      sampleCount: number;
    }>;
  };
  benchmark: {
    totalRuns: number;
    scenarioCount: number;
    scenarios: Array<{
      workloadId: "W2" | "W6";
      scenarioId: string;
      totalAvgMs: number;
      totalP95Ms: number;
      executorAvgMs: number;
      executorP95Ms: number;
    }>;
  };
  baseline: {
    totalTasks: number;
    passedTasks: number;
    passRate: number;
    avgGlueLoc: number;
    tasks: Array<{
      baselineId: string;
      taskId: string;
      datasetId: string;
      avgGlueLoc: number;
      avgRuntimeDefectCount: number;
    }>;
  };
}

async function main() {
  const options = parseCliOptions(process.argv.slice(2));
  const runIds = buildPaperSnapshotRunIds(options.snapshotId);

  runBunScript("eval:validate:schema-negative", [
    `--run-id=${runIds.schemaValidation}`,
    "--json",
  ]);
  runBunScript("eval:validate:scalar-differential", [
    `--run-id=${runIds.scalarDifferential}`,
    "--json",
  ]);
  runBunScript("eval:validate:scalar-negative", [
    `--run-id=${runIds.negativeScalarValidation}`,
    "--json",
  ]);
  runBunScript("eval:validate:suite", [
    `--run-id=${runIds.validation}`,
    `--seeds=${options.validationSeeds.join(",")}`,
    "--json",
  ]);
  runBunScript("eval:benchmark:suite", [
    `--run-id=${runIds.benchmark}`,
    `--workloads=${options.benchmarkWorkloads.join(",")}`,
    `--scenarios=${options.benchmarkScenarios.join(",")}`,
    `--iterations=${options.benchmarkIterations}`,
    `--warmup=${options.benchmarkWarmup}`,
    "--json",
  ]);
  runBunScript("eval:baseline:tasks", [
    `--run-id=${runIds.baseline}`,
    "--json",
  ]);

  for (const runId of Object.values(runIds)) {
    runBunScript("eval:aggregate", [`--run-id=${runId}`]);
  }

  const summary = buildPaperSnapshotSummary(options.snapshotId, runIds);
  const snapshotRoot = resolve(process.cwd(), "artifacts/paper-eval", options.snapshotId);

  mkdirSync(snapshotRoot, { recursive: true });
  writeFileSync(
    resolve(snapshotRoot, "snapshot.json"),
    JSON.stringify(summary, null, 2) + "\n",
    "utf8",
  );
  writeFileSync(
    resolve(snapshotRoot, "snapshot.md"),
    renderPaperSnapshotMarkdown(summary),
    "utf8",
  );

  if (options.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  console.log(renderPaperSnapshotMarkdown(summary));
}

export function buildPaperSnapshotRunIds(snapshotId: string): SnapshotRunIds {
  return {
    schemaValidation: `${snapshotId}-schema`,
    scalarDifferential: `${snapshotId}-scalar`,
    negativeScalarValidation: `${snapshotId}-scalar-negative`,
    validation: `${snapshotId}-validation`,
    benchmark: `${snapshotId}-benchmark`,
    baseline: `${snapshotId}-baseline`,
  };
}

export function buildPaperSnapshotSummary(
  snapshotId: string,
  runIds: SnapshotRunIds,
): PaperSnapshotSummary {
  const schemaValidation = aggregateExperimentRun(
    resolve(process.cwd(), "artifacts/paper-eval", runIds.schemaValidation),
  ).schemaValidation;
  const scalarDifferential = aggregateExperimentRun(
    resolve(process.cwd(), "artifacts/paper-eval", runIds.scalarDifferential),
  ).scalarDifferential;
  const negativeScalarValidation = aggregateExperimentRun(
    resolve(process.cwd(), "artifacts/paper-eval", runIds.negativeScalarValidation),
  ).negativeScalarValidation;
  const validation = aggregateExperimentRun(
    resolve(process.cwd(), "artifacts/paper-eval", runIds.validation),
  ).validation;
  const benchmark = aggregateExperimentRun(
    resolve(process.cwd(), "artifacts/paper-eval", runIds.benchmark),
  ).benchmark;
  const baseline = aggregateExperimentRun(
    resolve(process.cwd(), "artifacts/paper-eval", runIds.baseline),
  ).baseline;

  if (
    !schemaValidation ||
    !scalarDifferential ||
    !negativeScalarValidation ||
    !validation ||
    !benchmark ||
    !baseline
  ) {
    throw new Error("Snapshot summary tidak lengkap karena ada suite yang belum tersedia.");
  }

  return {
    snapshotId,
    createdAt: new Date().toISOString(),
    runIds,
    schemaValidation: {
      totalCases: schemaValidation.overview.totalCases,
      passedCases: schemaValidation.overview.passedCases,
      passRate: schemaValidation.overview.passRate,
    },
    scalarDifferential: {
      totalSamples: scalarDifferential.overview.totalSamples,
      passedSamples: scalarDifferential.overview.passedSamples,
      passRate: scalarDifferential.overview.passRate,
      providers: scalarDifferential.providerSummaries.map((provider) => ({
        providerKind: provider.providerKind,
        passRate: provider.passRate,
      })),
    },
    negativeScalarValidation: {
      totalCases: negativeScalarValidation.overview.totalCases,
      passedCases: negativeScalarValidation.overview.passedCases,
      passRate: negativeScalarValidation.overview.passRate,
      providers: negativeScalarValidation.providerSummaries.map((provider) => ({
        providerKind: provider.providerKind,
        passRate: provider.passRate,
      })),
    },
    validation: {
      totalSamples: validation.overview.totalSamples,
      passedSamples: validation.overview.passedSamples,
      passRate: validation.overview.passRate,
      typeWitnessPassRate: validation.overview.typeWitnessPassRate,
      perTask: validation.taskSummaries.map((task) => ({
        taskId: task.taskId,
        passRate: task.passRate,
        sampleCount: task.sampleCount,
      })),
    },
    benchmark: {
      totalRuns: benchmark.overview.totalRuns,
      scenarioCount: benchmark.overview.scenarioCount,
      scenarios: benchmark.scenarioSummaries.map((scenario) => ({
        workloadId: scenario.workloadId,
        scenarioId: scenario.scenarioId,
        totalAvgMs: scenario.totalAvgMs,
        totalP95Ms: scenario.totalP95Ms,
        executorAvgMs: scenario.executorAvgMs,
        executorP95Ms: scenario.executorP95Ms,
      })),
    },
    baseline: {
      totalTasks: baseline.overview.totalTasks,
      passedTasks: baseline.overview.passedTasks,
      passRate: baseline.overview.passRate,
      avgGlueLoc: baseline.overview.avgGlueLoc,
      tasks: baseline.taskSummaries.map((task) => ({
        baselineId: task.baselineId,
        taskId: task.taskId,
        datasetId: task.datasetId,
        avgGlueLoc: task.avgGlueLoc,
        avgRuntimeDefectCount: task.avgRuntimeDefectCount,
      })),
    },
  };
}

export function renderPaperSnapshotMarkdown(summary: PaperSnapshotSummary): string {
  const lines: string[] = [];

  lines.push(`# Paper Snapshot: ${summary.snapshotId}`);
  lines.push("");
  lines.push(`Created: \`${summary.createdAt}\``);
  lines.push("");
  lines.push("## Run IDs");
  lines.push("");
  lines.push(`- schema validation: \`${summary.runIds.schemaValidation}\``);
  lines.push(`- scalar differential: \`${summary.runIds.scalarDifferential}\``);
  lines.push(`- negative scalar validation: \`${summary.runIds.negativeScalarValidation}\``);
  lines.push(`- validation: \`${summary.runIds.validation}\``);
  lines.push(`- benchmark: \`${summary.runIds.benchmark}\``);
  lines.push(`- baseline: \`${summary.runIds.baseline}\``);
  lines.push("");
  lines.push("## Safety Summary");
  lines.push("");
  lines.push("| Suite | Passed | Total | Pass rate |");
  lines.push("| --- | ---: | ---: | ---: |");
  lines.push(`| Schema validation | ${summary.schemaValidation.passedCases} | ${summary.schemaValidation.totalCases} | ${formatPercent(summary.schemaValidation.passRate)} |`);
  lines.push(`| Scalar differential | ${summary.scalarDifferential.passedSamples} | ${summary.scalarDifferential.totalSamples} | ${formatPercent(summary.scalarDifferential.passRate)} |`);
  lines.push(`| Negative scalar validation | ${summary.negativeScalarValidation.passedCases} | ${summary.negativeScalarValidation.totalCases} | ${formatPercent(summary.negativeScalarValidation.passRate)} |`);
  lines.push(`| Query validation | ${summary.validation.passedSamples} | ${summary.validation.totalSamples} | ${formatPercent(summary.validation.passRate)} |`);
  lines.push("");
  lines.push(`Type witness pass rate: \`${formatPercent(summary.validation.typeWitnessPassRate)}\``);
  lines.push("");
  lines.push("## Benchmark Summary");
  lines.push("");
  lines.push("| Workload | Scenario | Total avg (ms) | Total p95 (ms) | Executor avg (ms) | Executor p95 (ms) |");
  lines.push("| --- | --- | ---: | ---: | ---: | ---: |");
  for (const scenario of summary.benchmark.scenarios) {
    lines.push(
      `| ${scenario.workloadId} | ${scenario.scenarioId} | ${scenario.totalAvgMs.toFixed(3)} | ${scenario.totalP95Ms.toFixed(3)} | ${scenario.executorAvgMs.toFixed(3)} | ${scenario.executorP95Ms.toFixed(3)} |`,
    );
  }
  lines.push("");
  lines.push("## Baseline Summary");
  lines.push("");
  lines.push(`Minimal baseline pass rate: \`${formatPercent(summary.baseline.passRate)}\``);
  lines.push(`Average glue LOC: \`${summary.baseline.avgGlueLoc.toFixed(3)}\``);
  lines.push("");
  lines.push("| Baseline | Task | Dataset | Glue LOC | Avg defects |");
  lines.push("| --- | --- | --- | ---: | ---: |");
  for (const task of summary.baseline.tasks) {
    lines.push(
      `| ${task.baselineId} | ${task.taskId} | ${task.datasetId} | ${task.avgGlueLoc.toFixed(3)} | ${task.avgRuntimeDefectCount.toFixed(3)} |`,
    );
  }
  lines.push("");

  return lines.join("\n");
}

function parseCliOptions(argv: string[]): CliOptions {
  const options: CliOptions = {
    benchmarkIterations: 8,
    benchmarkScenarios: [250, 1000, 5000],
    benchmarkWarmup: 2,
    benchmarkWorkloads: ["W2", "W6"],
    json: false,
    snapshotId: `${new Date().toISOString().slice(0, 10)}-pilot`,
    validationSeeds: [1, 7, 13],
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
      case "--snapshot-id":
        options.snapshotId = rawValue;
        break;
      case "--validation-seeds":
        options.validationSeeds = rawValue
          .split(",")
          .map((value) => parseInteger(flag, value.trim(), 0));
        break;
      case "--benchmark-scenarios":
        options.benchmarkScenarios = rawValue
          .split(",")
          .map((value) => parseInteger(flag, value.trim(), 1));
        break;
      case "--benchmark-workloads":
        options.benchmarkWorkloads = rawValue.split(",").map((value) => {
          const normalized = value.trim();
          if (normalized !== "W2" && normalized !== "W6") {
            throw new Error(`Argument "${flag}" harus berisi W2 atau W6.`);
          }
          return normalized;
        });
        break;
      case "--benchmark-iterations":
        options.benchmarkIterations = parseInteger(flag, rawValue, 1);
        break;
      case "--benchmark-warmup":
        options.benchmarkWarmup = parseInteger(flag, rawValue, 0);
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

function runBunScript(scriptName: string, args: string[]) {
  execFileSync(process.execPath, ["run", scriptName, ...args], {
    cwd: process.cwd(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

if (import.meta.main) {
  await main();
}
