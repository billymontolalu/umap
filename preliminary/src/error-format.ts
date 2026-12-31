import { LexerError } from "./schema/lexer.ts";
import { ParserError } from "./schema/parser.ts";
import type { SchemaDiagnostic } from "./schema/validate.ts";
import { QueryPlannerError } from "./planner/query-plan.ts";
import { WritePlannerError } from "./planner/write-plan.ts";
import { RuntimeBootstrapError } from "./runtime/bootstrap.ts";
import { RuntimeExecutionError } from "./runtime/executor.ts";
import { MongoConnectorError } from "./runtime/mongodb-connector.ts";
import { Neo4jConnectorError } from "./runtime/neo4j-connector.ts";
import { ScalarNormalizationError } from "./runtime/scalar-normalization.ts";
import { SQLConnectorError } from "./runtime/sql-connector.ts";
import { SchemaNormalizationError } from "./schema/normalize.ts";

export type UMapIssueSeverity = "error" | "warning";

export interface UMapIssueLocation {
  line: number;
  column: number;
}

export interface UMapIssue {
  severity: UMapIssueSeverity;
  scope: string;
  code: string;
  message: string;
  location?: UMapIssueLocation | undefined;
}

export function formatSchemaDiagnostics(
  diagnostics: SchemaDiagnostic[],
): UMapIssue[] {
  return diagnostics.map((diagnostic) => ({
    severity: diagnostic.severity,
    scope: "schema.validate",
    code: diagnostic.code,
    message: diagnostic.message,
    location: {
      line: diagnostic.span.line,
      column: diagnostic.span.column,
    },
  }));
}

export function formatThrownUMapError(error: unknown): UMapIssue | undefined {
  if (error instanceof LexerError) {
    return {
      severity: "error",
      scope: "schema.lex",
      code: "lexer_error",
      message: error.message,
      location: {
        line: error.span.line,
        column: error.span.column,
      },
    };
  }

  if (error instanceof ParserError) {
    return {
      severity: "error",
      scope: "schema.parse",
      code: "parser_error",
      message: error.message,
      location: {
        line: error.span.line,
        column: error.span.column,
      },
    };
  }

  if (error instanceof SchemaNormalizationError) {
    return {
      severity: "error",
      scope: "schema.normalize",
      code: error.code,
      message: error.message,
    };
  }

  if (error instanceof QueryPlannerError) {
    return {
      severity: "error",
      scope: "query.plan",
      code: error.code,
      message: error.message,
    };
  }

  if (error instanceof WritePlannerError) {
    return {
      severity: "error",
      scope: "write.plan",
      code: error.code,
      message: error.message,
    };
  }

  if (error instanceof RuntimeBootstrapError) {
    return {
      severity: "error",
      scope: "runtime.bootstrap",
      code: error.code,
      message: error.message,
    };
  }

  if (error instanceof RuntimeExecutionError) {
    return {
      severity: "error",
      scope: "runtime.execute",
      code: error.code,
      message: error.message,
    };
  }

  if (error instanceof ScalarNormalizationError) {
    return {
      severity: "error",
      scope: "runtime.scalar",
      code: error.code,
      message: error.message,
    };
  }

  if (error instanceof SQLConnectorError) {
    return {
      severity: "error",
      scope: "runtime.connector.sql",
      code: error.code,
      message: error.message,
    };
  }

  if (error instanceof MongoConnectorError) {
    return {
      severity: "error",
      scope: "runtime.connector.mongodb",
      code: error.code,
      message: error.message,
    };
  }

  if (error instanceof Neo4jConnectorError) {
    return {
      severity: "error",
      scope: "runtime.connector.neo4j",
      code: error.code,
      message: error.message,
    };
  }

  return undefined;
}

export function createUMapIssue(input: UMapIssue): UMapIssue {
  return input;
}

export function renderUMapIssue(issue: UMapIssue): string {
  const location = issue.location
    ? ` ${issue.location.line}:${issue.location.column}`
    : "";

  return `${issue.severity.toUpperCase()} [${issue.scope}:${issue.code}]${location} ${issue.message}`;
}

export function renderUMapIssues(issues: UMapIssue[]): string[] {
  return issues.map((issue) => renderUMapIssue(issue));
}
