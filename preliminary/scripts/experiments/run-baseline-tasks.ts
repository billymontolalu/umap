import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { runManualBaselineT1 } from "../../experiments/baselines/B1/T1/manual.ts";
import { runManualBaselineT2 } from "../../experiments/baselines/B1/T2/manual.ts";
import { runManualBaselineT4 } from "../../experiments/baselines/B1/T4/manual.ts";
import { runManualBaselineT5 } from "../../experiments/baselines/B1/T5/manual.ts";
import {
  canonicalizeValue,
  countPayloadMismatches,
  loadTaskExpectedPayload,
} from "./expected-loader.ts";
import { prepareRunArtifacts } from "./run-artifacts.ts";

interface CliOptions {
  baselineId: string;
  out?: string | undefined;
  json: boolean;
  label?: string | undefined;
  runId?: string | undefined;
  taskIds?: string[] | undefined;
}

export interface BaselineRecord {
  taskId: string;
  baselineId: string;
  datasetId: string;
  seed: number;
  supported: boolean;
  pass: boolean;
  glueLoc: number;
  runtimeDefectCount: number;
  preExecutionMismatchCount: number;
  totalDurationMs: number;
  notes: string;
}

interface BaselineTaskCase {
  taskId: string;
  datasetId: string;
  baselineId: "B1";
  implementationPath: string;
  loadExpected: () => unknown;
  execute: () => unknown;
}

async function main() {
  const options = parseCliOptions(process.argv.slice(2));
  const cases = buildBaselineTaskCases(options.baselineId);
  const selectedCases = options.taskIds
    ? cases.filter((sample) => options.taskIds?.includes(sample.taskId))
    : cases;

  if (selectedCases.length === 0) {
    throw new Error("Tidak ada baseline task yang tersedia untuk konfigurasi ini.");
  }

  const records: BaselineRecord[] = [];
  let outputPath = options.out;

  if (options.runId) {
    const prepared = prepareRunArtifacts({
      runId: options.runId,
      label: options.label,
      suite: "baseline",
      scriptName: "run-baseline-tasks",
      argv: process.argv.slice(2),
      taskIds: selectedCases.map((sample) => sample.taskId),
      datasetIds: selectedCases.map((sample) => sample.datasetId),
      schemaIds: [],
      sampleIds: selectedCases.map((sample) => `${sample.baselineId}_${sample.taskId}`),
      seeds: [0],
    });
    outputPath = outputPath ?? prepared.baselinePath;
  }

  for (const sample of selectedCases) {
    records.push(await runBaselineTaskCase(sample));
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

  console.log(renderBaselineSummary(records, outputPath));
}

export function buildBaselineTaskCases(baselineId: string): BaselineTaskCase[] {
  if (baselineId !== "B1") {
    return [];
  }

  return [
    {
      taskId: "T1",
      datasetId: "D1",
      baselineId: "B1",
      implementationPath: resolve(
        process.cwd(),
        "experiments/baselines/B1/T1/manual.ts",
      ),
      loadExpected: () => loadTaskExpectedPayload("T1"),
      execute: () => runManualBaselineT1(),
    },
    {
      taskId: "T2",
      datasetId: "D1",
      baselineId: "B1",
      implementationPath: resolve(
        process.cwd(),
        "experiments/baselines/B1/T2/manual.ts",
      ),
      loadExpected: () => loadTaskExpectedPayload("T2"),
      execute: () => runManualBaselineT2(),
    },
    {
      taskId: "T4",
      datasetId: "D0",
      baselineId: "B1",
      implementationPath: resolve(
        process.cwd(),
        "experiments/baselines/B1/T4/manual.ts",
      ),
      loadExpected: () => loadTaskExpectedPayload("T4"),
      execute: () => runManualBaselineT4(),
    },
    {
      taskId: "T5",
      datasetId: "D3",
      baselineId: "B1",
      implementationPath: resolve(
        process.cwd(),
        "experiments/baselines/B1/T5/manual.ts",
      ),
      loadExpected: () => loadTaskExpectedPayload("T5"),
      execute: () => runManualBaselineT5(),
    },
  ];
}

export async function runBaselineTaskCase(
  sample: BaselineTaskCase,
): Promise<BaselineRecord> {
  const startedAt = performance.now();

  try {
    const expected = canonicalizeValue(sample.loadExpected());
    const actual = canonicalizeValue(await sample.execute());
    const runtimeDefectCount = countPayloadMismatches(expected, actual);

    return {
      taskId: sample.taskId,
      baselineId: sample.baselineId,
      datasetId: sample.datasetId,
      seed: 0,
      supported: true,
      pass: runtimeDefectCount === 0,
      glueLoc: countGlueLoc(sample.implementationPath),
      runtimeDefectCount,
      preExecutionMismatchCount: 0,
      totalDurationMs: performance.now() - startedAt,
      notes: `manual baseline using ${sample.implementationPath}`,
    };
  } catch (error) {
    return {
      taskId: sample.taskId,
      baselineId: sample.baselineId,
      datasetId: sample.datasetId,
      seed: 0,
      supported: true,
      pass: false,
      glueLoc: countGlueLoc(sample.implementationPath),
      runtimeDefectCount: 1,
      preExecutionMismatchCount: 0,
      totalDurationMs: performance.now() - startedAt,
      notes: error instanceof Error ? error.message : String(error),
    };
  }
}

export function renderBaselineSummary(
  records: BaselineRecord[],
  outputPath?: string | undefined,
): string {
  const passed = records.filter((record) => record.pass).length;
  const lines = [
    `Baseline task suite: ${passed}/${records.length} tasks passed.`,
  ];

  for (const record of records) {
    lines.push(
      `${record.pass ? "PASS" : "FAIL"} ${record.baselineId}.${record.taskId} ` +
        `[defects=${record.runtimeDefectCount} glueLoc=${record.glueLoc}] ` +
        `(${record.totalDurationMs.toFixed(2)} ms)`,
    );
  }

  if (outputPath) {
    lines.push(`NDJSON ditulis ke ${outputPath}`);
  }

  return lines.join("\n");
}

function parseCliOptions(argv: string[]): CliOptions {
  const options: CliOptions = {
    baselineId: "B1",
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
      case "--baseline":
        options.baselineId = rawValue;
        break;
      case "--out":
        options.out = resolve(process.cwd(), rawValue);
        break;
      case "--label":
        options.label = rawValue;
        break;
      case "--run-id":
        options.runId = rawValue;
        break;
      case "--task":
        options.taskIds = rawValue
          .split(",")
          .map((value) => value.trim())
          .filter((value) => value.length > 0);
        break;
      default:
        throw new Error(`Argument "${flag}" tidak dikenal.`);
    }
  }

  return options;
}

function countGlueLoc(filePath: string): number {
  const source = readFileSync(filePath, "utf8").split(/\r?\n/);
  let inBlockComment = false;
  let count = 0;

  for (const rawLine of source) {
    let line = rawLine.trim();

    if (!inBlockComment && line.length === 0) {
      continue;
    }

    if (inBlockComment) {
      const endIndex = line.indexOf("*/");
      if (endIndex === -1) {
        continue;
      }
      line = line.slice(endIndex + 2).trim();
      inBlockComment = false;
      if (line.length === 0) {
        continue;
      }
    }

    if (line.startsWith("/*")) {
      const endIndex = line.indexOf("*/", 2);
      if (endIndex === -1) {
        inBlockComment = true;
        continue;
      }
      line = line.slice(endIndex + 2).trim();
      if (line.length === 0) {
        continue;
      }
    }

    if (line.startsWith("//")) {
      continue;
    }

    count += 1;
  }

  return count;
}

if (import.meta.main) {
  await main();
}
