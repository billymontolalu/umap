import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import {
  buildBoundedValidationCases,
  renderSummary,
  runValidationCase,
} from "./run-bounded-validation.ts";
import type {
  BoundedValidationCase,
  ValidationRecord,
} from "./run-bounded-validation.ts";
import { prepareRunArtifacts } from "./run-artifacts.ts";
import { buildSeededValidationCases } from "./run-seeded-validation.ts";

interface CliOptions {
  out?: string | undefined;
  json: boolean;
  label?: string | undefined;
  runId?: string | undefined;
  sampleId?: string | undefined;
  seeds: number[];
}

interface ValidationSuiteEntry {
  sample: BoundedValidationCase;
  seed: number;
}

async function main() {
  const options = parseCliOptions(process.argv.slice(2));
  const entries = buildValidationSuiteEntries(options.seeds);
  const selectedEntries = options.sampleId
    ? entries.filter((entry) => entry.sample.sampleId === options.sampleId)
    : entries;

  if (selectedEntries.length === 0) {
    throw new Error(
      options.sampleId
        ? `Sample "${options.sampleId}" tidak ditemukan.`
        : "Tidak ada validation suite entry yang tersedia.",
    );
  }

  const records: ValidationRecord[] = [];
  let outputPath = options.out;

  if (options.runId) {
    const prepared = prepareRunArtifacts({
      runId: options.runId,
      label: options.label,
      suite: "validation",
      scriptName: "run-validation-suite",
      argv: process.argv.slice(2),
      taskIds: selectedEntries.map((entry) => entry.sample.queryId),
      datasetIds: selectedEntries.map((entry) => entry.sample.datasetId),
      schemaIds: selectedEntries.map((entry) => entry.sample.schemaId),
      sampleIds: selectedEntries.map((entry) => entry.sample.sampleId),
      seeds: selectedEntries.map((entry) => entry.seed),
    });
    outputPath = outputPath ?? prepared.validationPath;
  }

  for (const entry of selectedEntries) {
    records.push(await runValidationCase(entry.sample, entry.seed));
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

export function buildValidationSuiteEntries(seeds: number[]): ValidationSuiteEntry[] {
  const entries: ValidationSuiteEntry[] = [];

  for (const sample of buildBoundedValidationCases()) {
    entries.push({ sample, seed: 0 });
  }

  for (const seed of seeds) {
    for (const sample of buildSeededValidationCases(seed)) {
      entries.push({ sample, seed });
    }
  }

  return entries;
}

function parseCliOptions(argv: string[]): CliOptions {
  const options: CliOptions = {
    json: false,
    seeds: [1, 7, 13],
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
      case "--seed":
        options.seeds = [parseInteger(flag, rawValue)];
        break;
      case "--seeds":
        options.seeds = rawValue
          .split(",")
          .map((value) => parseInteger(flag, value.trim()));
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

if (import.meta.main) {
  await main();
}
