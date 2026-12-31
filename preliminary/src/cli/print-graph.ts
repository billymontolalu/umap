import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  createUMapIssue,
  formatSchemaDiagnostics,
  formatThrownUMapError,
  normalizeSchema,
  parseSchema,
  renderUMapIssues,
} from "../index.ts";

const inputPath = process.argv[2];

if (!inputPath) {
  console.error("Usage: bun run src/cli/print-graph.ts <schema-file>");
  process.exit(1);
}

try {
  const absolutePath = resolve(process.cwd(), inputPath);
  const source = readFileSync(absolutePath, "utf8");
  const ast = parseSchema(source);
  const result = normalizeSchema(ast);

  if (!result.ok) {
    for (const line of renderUMapIssues(formatSchemaDiagnostics(result.diagnostics))) {
      console.error(line);
    }
    process.exit(1);
  }

  console.log(JSON.stringify(result.schema, null, 2));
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
        scope: "cli.print_graph",
        code: "unhandled_error",
        message: error.message,
      }),
    ])[0]);
    process.exit(1);
  }

  throw error;
}
