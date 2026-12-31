import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

import { renderReferenceTypeWitnessSource } from "../../src/index.ts";
import type {
  BuildQueryPlanInput,
  ReferenceShape,
} from "../../src/index.ts";

export interface TypeWitnessCase {
  sampleId: string;
  generatedModulePath: string;
  input: BuildQueryPlanInput;
}

export interface TypeWitnessCheckResult {
  ok: boolean;
  filePath: string;
  failureText: string | null;
}

export function writeTypeWitnessFile(
  sample: TypeWitnessCase,
  shape: ReferenceShape,
  outputFilePath?: string | undefined,
): string {
  const filePath =
    outputFilePath ??
    resolve(
      process.cwd(),
      ".tmp/experiments/type-witnesses",
      `${sample.sampleId}.ts`,
    );
  const moduleImportPath = toImportPath(
    relative(
      dirname(filePath),
      resolve(process.cwd(), sample.generatedModulePath),
    ),
  );
  const source = renderReferenceTypeWitnessSource({
    generatedModuleImportPath: moduleImportPath,
    modelName: sample.input.modelName,
    action: sample.input.action,
    args: sample.input.args,
    expectedShape: shape,
  });

  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, source, "utf8");

  return filePath;
}

export function checkTypeWitness(
  sample: TypeWitnessCase,
  shape: ReferenceShape,
): TypeWitnessCheckResult {
  const filePath = writeTypeWitnessFile(sample, shape);
  const projectPath = writeTypeWitnessProjectConfig(filePath);
  const result = spawnSync(
    "bunx",
    ["--package", "typescript@6.0.3", "tsc", "--project", projectPath, "--pretty", "false"],
    {
      cwd: process.cwd(),
      encoding: "utf8",
    },
  );
  const output = [result.stdout, result.stderr]
    .filter((chunk) => chunk && chunk.trim().length > 0)
    .join("\n")
    .trim();

  return {
    ok: result.status === 0,
    filePath,
    failureText: result.status === 0 ? null : output.length > 0 ? output : null,
  };
}

function writeTypeWitnessProjectConfig(filePath: string): string {
  const projectPath = filePath.replace(/\.ts$/, ".tsconfig.json");
  const extendsPath = toImportPath(
    relative(dirname(projectPath), resolve(process.cwd(), "tsconfig.json")),
  );
  const sourceFileName = filePath.slice(filePath.lastIndexOf("/") + 1);

  writeFileSync(
    projectPath,
    JSON.stringify(
      {
        extends: extendsPath,
        include: [sourceFileName],
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );

  return projectPath;
}

function toImportPath(value: string): string {
  const normalized = value.replaceAll("\\", "/");

  if (normalized.startsWith(".")) {
    return normalized;
  }

  return `./${normalized}`;
}
