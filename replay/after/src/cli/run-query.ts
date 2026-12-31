import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  buildQueryPlan,
  createUMapIssue,
  createConnectorRegistryFromSchema,
  createQueryExecutionTrace,
  createRuntimeFromSchema,
  executePlannedQuery,
  formatSchemaDiagnostics,
  formatQueryExecutionTrace,
  formatThrownUMapError,
  normalizeSchema,
  parseSchema,
  renderUMapIssues,
} from "../index.ts";

const cliArgs = process.argv.slice(2);
const traceOutput = cliArgs.includes("--trace");
const positionalArgs = cliArgs.filter((arg) => arg !== "--trace");

const inputPath = positionalArgs[0];
const modelName = positionalArgs[1];
const action = positionalArgs[2];
const argsJson = positionalArgs[3];

if (!inputPath || !modelName || !action) {
  console.error(
    "Usage: bun run src/cli/run-query.ts [--trace] <schema-file> <model> <findMany|findFirst|findUnique|page|count|aggregate|create|update|delete> [args-json]",
  );
  process.exit(1);
}

let executionTrace: ReturnType<typeof createQueryExecutionTrace> | undefined;

const isQueryAction =
  action === "findMany" || action === "findFirst" || action === "findUnique" || action === "page";
const isSingleSourceAction =
  action === "count" || action === "aggregate";
const isWriteAction =
  action === "create" || action === "update" || action === "delete";

if (!isQueryAction && !isSingleSourceAction && !isWriteAction) {
  console.error(`Unsupported action "${action}". Expected "findMany", "findFirst", "findUnique", "page", "count", "aggregate", "create", "update", or "delete".`);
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
  const result = isQueryAction
    ? await (async () => {
      const plan = buildQueryPlan(normalized.schema, {
        modelName,
        action,
        args,
      });
      const connectors = createConnectorRegistryFromSchema(normalized.schema);

      executionTrace = traceOutput ? createQueryExecutionTrace(plan) : undefined;

      return executePlannedQuery(
        normalized.schema,
        connectors,
        plan,
        {
          trace: executionTrace,
        },
      );
    })()
    : isSingleSourceAction
      ? await (async () => {
        const runtime = createRuntimeFromSchema(normalized.schema);

        if (action === "count") {
          return runtime.count(modelName, args);
        }

        return runtime.aggregate(modelName, args ?? {});
      })()
    : await (async () => {
      const runtime = createRuntimeFromSchema(normalized.schema);

      if (action === "create") {
        return runtime.create(modelName, args);
      }

      if (action === "update") {
        return runtime.update(modelName, args);
      }

      return runtime.delete(modelName, args);
    })();

  if (traceOutput && executionTrace) {
    console.error(formatQueryExecutionTrace(executionTrace));
  }

  console.log(JSON.stringify(result, null, 2));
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

  if (traceOutput && executionTrace && executionTrace.events.length > 0) {
    console.error(formatQueryExecutionTrace(executionTrace));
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
        scope: "cli.run_query",
        code: "unhandled_error",
        message: error.message,
      }),
    ])[0]);
    process.exit(1);
  }

  throw error;
}
