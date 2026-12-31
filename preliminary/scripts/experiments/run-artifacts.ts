import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import { resolve } from "node:path";

import { loadVersionedTaskMetadata } from "./task-loader.ts";

export interface PreparedRunArtifacts {
  rootDir: string;
  validationPath: string;
  benchmarkPath: string;
  baselinePath: string;
  manifestPath: string;
  environmentPath: string;
}

export interface RunManifestInput {
  runId: string;
  label?: string | undefined;
  suite: "validation" | "benchmark" | "baseline";
  scriptName: string;
  argv: string[];
  taskIds: string[];
  datasetIds: string[];
  schemaIds: string[];
  sampleIds: string[];
  seeds: number[];
}

export interface ExperimentRunManifest {
  runId: string;
  label?: string | undefined;
  suite: "validation" | "benchmark" | "baseline";
  scriptName: string;
  argv: string[];
  cwd: string;
  createdAt: string;
  git: {
    commit: string | null;
    branch: string | null;
  };
  selection: {
    taskIds: string[];
    datasetIds: string[];
    schemaIds: string[];
    sampleIds: string[];
    seeds: number[];
  };
  tasks: Array<{
    taskId: string;
    title: string;
    summary: string;
    datasetId: string;
    schemaId: string;
    expectedOutcome: "conforms" | "rejects";
  }>;
}

export interface EnvironmentManifest {
  platform: string;
  arch: string;
  hostname: string;
  cpuModel: string | null;
  cpuCount: number;
  totalMemoryBytes: number;
  bunVersion: string | null;
  nodeVersion: string;
  dockerVersion: string | null;
}

export function prepareRunArtifacts(
  input: RunManifestInput,
): PreparedRunArtifacts {
  const rootDir = resolve(process.cwd(), "artifacts/paper-eval", input.runId);
  const validationPath = resolve(rootDir, "validation.ndjson");
  const benchmarkPath = resolve(rootDir, "benchmark.ndjson");
  const baselinePath = resolve(rootDir, "baseline.ndjson");
  const manifestPath = resolve(rootDir, "manifest.json");
  const environmentPath = resolve(rootDir, "environment.json");

  mkdirSync(rootDir, { recursive: true });
  mkdirSync(resolve(rootDir, "logs"), { recursive: true });
  mkdirSync(resolve(rootDir, "summary"), { recursive: true });

  const manifest = buildExperimentRunManifest(input);
  const environment = collectEnvironmentManifest();

  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  writeFileSync(
    environmentPath,
    JSON.stringify(environment, null, 2) + "\n",
    "utf8",
  );

  return {
    rootDir,
    validationPath,
    benchmarkPath,
    baselinePath,
    manifestPath,
    environmentPath,
  };
}

export function buildExperimentRunManifest(
  input: RunManifestInput,
): ExperimentRunManifest {
  const uniqueTaskIds = uniqueSorted(input.taskIds);
  const tasks = uniqueTaskIds.map((taskId) => loadVersionedTaskMetadata(taskId));

  return {
    runId: input.runId,
    label: input.label,
    suite: input.suite,
    scriptName: input.scriptName,
    argv: [...input.argv],
    cwd: process.cwd(),
    createdAt: new Date().toISOString(),
    git: {
      commit: runCommandOrNull("git", ["rev-parse", "HEAD"]),
      branch: runCommandOrNull("git", ["branch", "--show-current"]),
    },
    selection: {
      taskIds: uniqueTaskIds,
      datasetIds: uniqueSorted(input.datasetIds),
      schemaIds: uniqueSorted(input.schemaIds),
      sampleIds: uniqueSorted(input.sampleIds),
      seeds: uniqueSortedNumbers(input.seeds),
    },
    tasks,
  };
}

export function collectEnvironmentManifest(): EnvironmentManifest {
  const cpus = os.cpus();

  return {
    platform: os.platform(),
    arch: os.arch(),
    hostname: os.hostname(),
    cpuModel: cpus.length > 0 ? cpus[0]!.model : null,
    cpuCount: cpus.length,
    totalMemoryBytes: os.totalmem(),
    bunVersion: typeof Bun !== "undefined" ? Bun.version : null,
    nodeVersion: process.versions.node,
    dockerVersion: runCommandOrNull("docker", ["--version"]),
  };
}

function runCommandOrNull(command: string, args: string[]): string | null {
  try {
    const output = execFileSync(command, args, {
      cwd: process.cwd(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();

    return output.length > 0 ? output : null;
  } catch {
    return null;
  }
}

function uniqueSorted(values: string[]): string[] {
  return Array.from(new Set(values)).sort();
}

function uniqueSortedNumbers(values: number[]): number[] {
  return Array.from(new Set(values)).sort((left, right) => left - right);
}
