import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { BuildQueryPlanInput, QueryAction } from "../../src/index.ts";

export interface VersionedTaskMetadata {
  taskId: string;
  title: string;
  summary: string;
  datasetId: string;
  schemaId: string;
  expectedOutcome: "conforms" | "rejects";
}

export function loadVersionedTaskInput(taskId: string): BuildQueryPlanInput {
  const filePath = resolve(
    process.cwd(),
    "experiments/tasks",
    taskId,
    "query.json",
  );
  const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;

  if (!isQueryPlanInput(parsed)) {
    throw new Error(
      `Task definition "${taskId}" tidak valid sebagai BuildQueryPlanInput.`,
    );
  }

  return parsed;
}

export function loadVersionedTaskMetadata(taskId: string): VersionedTaskMetadata {
  const filePath = resolve(
    process.cwd(),
    "experiments/tasks",
    taskId,
    "meta.json",
  );
  const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;

  if (!isVersionedTaskMetadata(parsed, taskId)) {
    throw new Error(
      `Task metadata "${taskId}" tidak valid sebagai VersionedTaskMetadata.`,
    );
  }

  return parsed;
}

function isQueryPlanInput(value: unknown): value is BuildQueryPlanInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.modelName === "string" &&
    isQueryAction(candidate.action)
  );
}

function isQueryAction(value: unknown): value is QueryAction {
  return (
    value === "findMany" ||
    value === "findFirst" ||
    value === "findUnique" ||
    value === "page"
  );
}

function isVersionedTaskMetadata(
  value: unknown,
  taskId: string,
): value is VersionedTaskMetadata {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    candidate.taskId === taskId &&
    typeof candidate.title === "string" &&
    typeof candidate.summary === "string" &&
    typeof candidate.datasetId === "string" &&
    typeof candidate.schemaId === "string" &&
    (candidate.expectedOutcome === "conforms" ||
      candidate.expectedOutcome === "rejects")
  );
}
