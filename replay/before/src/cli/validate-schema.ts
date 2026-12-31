import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  createUMapIssue,
  formatSchemaDiagnostics,
  formatThrownUMapError,
  parseSchema,
  renderUMapIssues,
  validateSchema,
} from "../index.ts";

const inputPath = process.argv[2];

if (!inputPath) {
  console.error("Usage: bun run src/cli/validate-schema.ts <schema-file>");
  process.exit(1);
}

try {
  const absolutePath = resolve(process.cwd(), inputPath);
  const source = readFileSync(absolutePath, "utf8");
  const ast = parseSchema(source);
  const result = validateSchema(ast);

  if (result.diagnostics.length === 0) {
    console.log("Schema is valid.");
    process.exit(0);
  }

  for (const line of renderUMapIssues(formatSchemaDiagnostics(result.diagnostics))) {
    console.log(line);
  }

  process.exit(result.ok ? 0 : 1);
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
        scope: "cli.validate",
        code: "unhandled_error",
        message: error.message,
      }),
    ])[0]);
    process.exit(1);
  }

  throw error;
}
