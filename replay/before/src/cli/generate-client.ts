import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  createUMapIssue,
  formatSchemaDiagnostics,
  formatThrownUMapError,
  generateClientArtifacts,
  normalizeSchema,
  parseSchema,
  resolveGeneratorConfig,
  resolveGeneratorOutputPath,
  renderUMapIssues,
  writeGeneratedClient,
} from "../index.ts";

const inputPath = process.argv[2];

if (!inputPath) {
  console.error("Usage: bun run src/cli/generate-client.ts <schema-file>");
  process.exit(1);
}

try {
  const absoluteSchemaPath = resolve(process.cwd(), inputPath);
  const source = readFileSync(absoluteSchemaPath, "utf8");
  const ast = parseSchema(source);
  const normalized = normalizeSchema(ast);

  if (!normalized.ok) {
    for (const line of renderUMapIssues(formatSchemaDiagnostics(normalized.diagnostics))) {
      console.error(line);
    }
    process.exit(1);
  }

  const generatorConfig = resolveGeneratorConfig(ast);
  const outputDir = resolveGeneratorOutputPath(absoluteSchemaPath, generatorConfig);
  const result = generateClientArtifacts(normalized.schema);
  const writtenFiles = writeGeneratedClient(outputDir, result);

  for (const filePath of writtenFiles) {
    console.log(filePath);
  }
} catch (error) {
  const issue = formatThrownUMapError(error);
  if (issue) {
    console.error(renderUMapIssues([issue])[0]);
    process.exit(1);
  }

  if (error instanceof Error) {
    console.error(renderUMapIssues([
      createUMapIssue({
        severity: "error",
        scope: "cli.generate_client",
        code: "unhandled_error",
        message: error.message,
      }),
    ])[0]);
    process.exit(1);
  }

  throw error;
}
