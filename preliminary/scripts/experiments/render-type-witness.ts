import { resolve } from "node:path";

import { buildReferenceResultShape } from "../../src/index.ts";

import { buildBoundedValidationCases } from "./run-bounded-validation.ts";
import { writeTypeWitnessFile } from "./type-witness.ts";

interface CliOptions {
  sampleId?: string | undefined;
  out?: string | undefined;
}

async function main() {
  const options = parseCliOptions(process.argv.slice(2));

  if (!options.sampleId) {
    throw new Error('Argument "--sample=<id>" wajib diberikan.');
  }

  const sample = buildBoundedValidationCases().find(
    (candidate) => candidate.sampleId === options.sampleId,
  );

  if (!sample) {
    throw new Error(`Sample "${options.sampleId}" tidak ditemukan.`);
  }

  const schema = sample.loadSchema();
  const shape = buildReferenceResultShape(schema, sample.input);
  const filePath = writeTypeWitnessFile(
    sample,
    shape,
    options.out ??
      resolve(
        process.cwd(),
        ".tmp/experiments/type-witnesses",
        `${sample.sampleId}.ts`,
      ),
  );

  console.log(filePath);
}

function parseCliOptions(argv: string[]): CliOptions {
  const options: CliOptions = {};

  for (const argument of argv) {
    const [flag, rawValue] = argument.split("=", 2);
    if (rawValue === undefined) {
      throw new Error(`Argument "${argument}" harus memakai format --name=value.`);
    }

    switch (flag) {
      case "--sample":
        options.sampleId = rawValue;
        break;
      case "--out":
        options.out = resolve(process.cwd(), rawValue);
        break;
      default:
        throw new Error(`Argument "${flag}" tidak dikenal.`);
    }
  }

  return options;
}

await main();
