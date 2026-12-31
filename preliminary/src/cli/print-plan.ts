import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  buildQueryPlan,
  buildWritePlan,
  createUMapIssue,
  formatSchemaDiagnostics,
  formatQueryPlanExplain,
  formatWritePlanExplain,
  formatThrownUMapError,
  normalizeSchema,
  parseSchema,
  renderUMapIssues,
} from "../index.ts";

const cliArgs = process.argv.slice(2);
const jsonOutput = cliArgs.includes("--json");
const positionalArgs = cliArgs.filter((arg) => arg !== "--json");

const inputPath = positionalArgs[0];
const modelName = positionalArgs[1];
const action = positionalArgs[2];
const argsJson = positionalArgs[3];

if (!inputPath || !modelName || !action) {
  console.error(
    "Usage: bun run src/cli/print-plan.ts [--json] <schema-file> <model> <findMany|findFirst|findUnique|page|create|update|delete> [args-json]",
  );
  process.exit(1);
}

const isQueryAction =
  action === "findMany" || action === "findFirst" || action === "findUnique" || action === "page";
const isWriteAction =
  action === "create" || action === "update" || action === "delete";

if (!isQueryAction && !isWriteAction) {
  console.error(`Unsupported action "${action}". Expected "findMany", "findFirst", "findUnique", "page", "create", "update", or "delete".`);
  process.exit(1);
}

try {
  const absolutePath = resolve(process.cwd(), inputPath);
  const source = readFileSync(absolutePath, "utf8");
  const ast = parseSchema(source);
  const normalized = normalizeSchema(ast);

  if (!normalized.ok) {
    for (const line of renderUMapIssues(formatSchemaDiagnostics(normalized.diagnostics))) {
      console.error(line);
    }
    process.exit(1);
  }

  const args = argsJson ? JSON.parse(argsJson) : undefined;
  if (isQueryAction) {
    const plan = buildQueryPlan(normalized.schema, {
      modelName,
      action,
      args,
    });

    console.log(jsonOutput ? JSON.stringify(plan, null, 2) : formatQueryPlanExplain(plan));
    process.exit(0);
  }

  const plan = buildWritePlan(normalized.schema, {
    modelName,
    action,
    args,
  });

  console.log(jsonOutput ? JSON.stringify(plan, null, 2) : formatWritePlanExplain(plan));
} catch (error) {
  if (error instanceof SyntaxError && argsJson) {
    console.error(renderUMapIssues([
      createUMapIssue({
        severity: "error",
        scope: "cli.query_args",
        code: "invalid_json",
        message: `Invalid JSON: ${error.message}`,
      }),
    ])[0]);
    process.exit(1);
  }

  const issue = formatThrownUMapError(error);
  if (issue) {
    console.error(renderUMapIssues([issue])[0]);
    process.exit(1);
  }

  if (error instanceof Error) {
    console.error(renderUMapIssues([
      createUMapIssue({
        severity: "error",
        scope: "cli.print_plan",
        code: "unhandled_error",
        message: error.message,
      }),
    ])[0]);
    process.exit(1);
  }

  throw error;
}
