import { prepareRunArtifacts } from "./run-artifacts.ts";

interface CliOptions {
  runId?: string | undefined;
  label?: string | undefined;
  taskIds: string[];
  datasetIds: string[];
  schemaIds: string[];
  sampleIds: string[];
  seeds: number[];
}

async function main() {
  const options = parseCliOptions(process.argv.slice(2));

  if (!options.runId) {
    throw new Error('Argument "--run-id=<id>" wajib diberikan.');
  }

  const prepared = prepareRunArtifacts({
    runId: options.runId,
    label: options.label,
    suite: "validation",
    scriptName: "write-env-manifest",
    argv: process.argv.slice(2),
    taskIds: options.taskIds,
    datasetIds: options.datasetIds,
    schemaIds: options.schemaIds,
    sampleIds: options.sampleIds,
    seeds: options.seeds,
  });

  console.log(JSON.stringify(prepared, null, 2));
}

function parseCliOptions(argv: string[]): CliOptions {
  const options: CliOptions = {
    taskIds: [],
    datasetIds: [],
    schemaIds: [],
    sampleIds: [],
    seeds: [],
  };

  for (const argument of argv) {
    const [flag, rawValue] = argument.split("=", 2);
    if (rawValue === undefined) {
      throw new Error(`Argument "${argument}" harus memakai format --name=value.`);
    }

    switch (flag) {
      case "--run-id":
        options.runId = rawValue;
        break;
      case "--label":
        options.label = rawValue;
        break;
      case "--tasks":
        options.taskIds = splitCsv(rawValue);
        break;
      case "--datasets":
        options.datasetIds = splitCsv(rawValue);
        break;
      case "--schemas":
        options.schemaIds = splitCsv(rawValue);
        break;
      case "--samples":
        options.sampleIds = splitCsv(rawValue);
        break;
      case "--seeds":
        options.seeds = splitCsv(rawValue).map((value) => parseInteger(flag, value));
        break;
      default:
        throw new Error(`Argument "${flag}" tidak dikenal.`);
    }
  }

  return options;
}

function splitCsv(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function parseInteger(flag: string, rawValue: string): number {
  const value = Number.parseInt(rawValue, 10);
  if (!Number.isInteger(value)) {
    throw new Error(`Argument "${flag}" harus integer.`);
  }

  return value;
}

await main();
