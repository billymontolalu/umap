import type {
  MaterializeStep,
  QueryCapabilityRequirements,
  QueryPlan,
  QueryPlanNode,
  QueryPlanRelationNode,
  QueryPlanStep,
  RelationFetchStep,
  RootFetchStep,
} from "./planner/query-plan.ts";
import type {
  RootWriteStep,
  WriteCapabilityRequirements,
  WritePlan,
} from "./planner/write-plan.ts";
import type { QueryExecutionTrace, QueryExecutionTraceEvent } from "./runtime/executor.ts";
import type { NormalizedSource } from "./schema/normalize.ts";

export function formatQueryPlanExplain(plan: QueryPlan): string {
  const stepMap = new Map(plan.steps.map((step) => [step.id, step]));
  const lines = [
    `Query plan for ${plan.modelName}.${plan.action}`,
    `Result cardinality: ${plan.resultCardinality}`,
    `Completion step: ${plan.completionStepId}`,
    "",
    "Execution tree:",
    ...renderPlanNode(plan.root, stepMap, 0),
    "",
    "Steps:",
    ...plan.steps.flatMap((step, index) => renderPlanStep(step, index + 1)),
  ];

  return lines.join("\n");
}

export function formatQueryExecutionTrace(trace: QueryExecutionTrace): string {
  const lines = [`Execution trace for ${trace.plan.modelName}.${trace.plan.action}`];

  if (trace.events.length === 0) {
    lines.push("No execution events were recorded.");
    return lines.join("\n");
  }

  lines.push("");

  trace.events.forEach((event, index) => {
    if (index > 0) {
      lines.push("");
    }

    lines.push(...renderTraceEvent(event, index + 1));
  });

  return lines.join("\n");
}

export function formatWritePlanExplain(plan: WritePlan): string {
  const step = plan.steps[0];
  const lines = [
    `Write plan for ${plan.modelName}.${plan.action}`,
    `Selection mode: ${plan.selectionMode}`,
    `Completion step: ${plan.completionStepId}`,
    "",
    "Step:",
    ...renderWriteStep(step),
  ];

  return lines.join("\n");
}

function renderPlanNode(
  node: QueryPlanNode,
  stepMap: Map<string, QueryPlanStep>,
  depth: number,
): string[] {
  const indent = "  ".repeat(depth);
  const fetchStep = stepMap.get(node.fetchStepId);
  const lines = [
    `${indent}- ${node.modelName} from ${formatSource(node.source)} [${node.selectionMode}]`,
    `${indent}  requested scalars: ${formatList(node.requestedScalarFields)}`,
    `${indent}  fetch scalars: ${formatList(node.fetchScalarFields)}`,
  ];

  if (fetchStep?.kind === "root_fetch" || fetchStep?.kind === "relation_fetch") {
    appendQueryModifiers(lines, `${indent}  `, fetchStep);
  }

  for (const relation of node.filterRelations) {
    lines.push(
      `${indent}  filter relation ${relation.fieldName} -> ${relation.targetModelName} ` +
        `[${formatRelationCardinality(relation)}] join ${formatRelationJoin(relation)}`,
    );
    lines.push(...renderPlanNode(relation.node, stepMap, depth + 2));
  }

  for (const relation of node.relations) {
    lines.push(
      `${indent}  selected relation ${relation.fieldName} -> ${relation.targetModelName} ` +
        `[${formatRelationCardinality(relation)}] join ${formatRelationJoin(relation)}`,
    );
    lines.push(...renderPlanNode(relation.node, stepMap, depth + 2));
  }

  return lines;
}

function renderPlanStep(step: QueryPlanStep, index: number): string[] {
  const lines = [`${index}. ${formatPlanStepTitle(step)}`, `   id: ${step.id}`];

  if (step.dependsOn.length > 0) {
    lines.push(`   depends on: ${step.dependsOn.join(", ")}`);
  }

  switch (step.kind) {
    case "root_fetch":
      renderFetchStepDetails(lines, step);
      break;
    case "relation_fetch":
      renderFetchStepDetails(lines, step);
      lines.push(`   relation: ${step.parentModelName}.${step.relationFieldName}`);
      lines.push(`   join: ${formatJoinFields(step.join.parentFields, step.join.targetFields)}`);
      break;
    case "stitch_relation":
      lines.push(`   relation: ${step.parentModelName}.${step.relationFieldName}`);
      lines.push(`   child model: ${step.childModelName}`);
      lines.push(`   cardinality: ${step.cardinality}`);
      lines.push(`   join: ${formatJoinFields(step.join.parentFields, step.join.targetFields)}`);
      break;
    case "materialize":
      renderMaterializeStepDetails(lines, step);
      break;
  }

  return lines;
}

function renderFetchStepDetails(
  lines: string[],
  step: RootFetchStep | RelationFetchStep,
) {
  lines.push(`   source: ${formatSource(step.source)}`);
  lines.push(`   projection: ${formatList(step.fetchScalarFields)}`);
  lines.push(`   requested scalars: ${formatList(step.requestedScalarFields)}`);
  appendQueryModifiers(lines, "   ", step);
  lines.push(`   required capabilities: ${formatCapabilities(step.requiredCapabilities)}`);
}

function renderMaterializeStepDetails(lines: string[], step: MaterializeStep) {
  lines.push(`   source: ${formatSource(step.source)}`);
  lines.push(`   fetch step: ${step.fetchStepId}`);
  lines.push(`   relation fields: ${formatList(step.relationFieldNames)}`);
}

function appendQueryModifiers(
  lines: string[],
  indent: string,
  step: RootFetchStep | RelationFetchStep,
) {
  if (step.where) {
    lines.push(`${indent}where: ${formatStructuredValue(step.where)}`);
  }

  if (step.orderBy) {
    lines.push(`${indent}orderBy: ${formatStructuredValue(step.orderBy)}`);
  }

  if (step.skip !== undefined) {
    lines.push(`${indent}skip: ${step.skip}`);
  }

  if (step.take !== undefined) {
    lines.push(`${indent}take: ${step.take}`);
  }
}

function formatPlanStepTitle(step: QueryPlanStep): string {
  switch (step.kind) {
    case "root_fetch":
      return `Fetch root ${step.modelName}`;
    case "relation_fetch":
      return `Fetch relation ${step.parentModelName}.${step.relationFieldName} -> ${step.modelName}`;
    case "stitch_relation":
      return `Stitch relation ${step.parentModelName}.${step.relationFieldName}`;
    case "materialize":
      return `Materialize ${step.modelName}`;
  }
}

function renderTraceEvent(
  event: QueryExecutionTraceEvent,
  index: number,
): string[] {
  const lines = [`${index}. ${formatTraceEventTitle(event)}`];

  if ("stepId" in event && event.stepId) {
    lines.push(`   step: ${event.stepId}`);
  }

  lines.push(`   path: ${event.path.join(".")}`);

  switch (event.kind) {
    case "fetch":
      lines.push(`   source: ${formatSource(event.source)}`);
      if (event.parentRowCount !== undefined) {
        lines.push(`   parent rows: ${event.parentRowCount}`);
      }
      lines.push(`   projection: ${formatList(event.projection)}`);
      if (event.join) {
        lines.push(`   join: ${event.join.field} IN ${formatStructuredValue(event.join.values)}`);
      }
      if (event.where) {
        lines.push(`   where: ${formatStructuredValue(event.where)}`);
      }
      if (event.orderBy) {
        lines.push(`   orderBy: ${formatStructuredValue(event.orderBy)}`);
      }
      if (event.skip !== undefined) {
        lines.push(`   skip: ${event.skip}`);
      }
      if (event.take !== undefined) {
        lines.push(`   take: ${event.take}`);
      }
      if (event.suppressedPagination) {
        lines.push("   pagination pushdown: suppressed on root fetch");
      }
      lines.push(`   executed connector read: ${event.executed ? "yes" : "no"}`);
      lines.push(`   rows returned: ${event.rowCount}`);
      break;
    case "filter_relation":
      lines.push(`   relation: ${event.parentModelName}.${event.relationFieldName}`);
      lines.push(`   child model: ${event.childModelName}`);
      lines.push(`   parent rows before: ${event.parentRowCountBefore}`);
      lines.push(`   child rows matched: ${event.childRowCount}`);
      lines.push(`   parent rows after: ${event.parentRowCountAfter}`);
      break;
    case "apply_root_ordering":
      lines.push(`   model: ${event.modelName}`);
      lines.push(`   rows: ${event.rowCount}`);
      lines.push(`   orderBy: ${formatStructuredValue(event.orderBy)}`);
      break;
    case "apply_root_pagination":
      lines.push(`   model: ${event.modelName}`);
      lines.push(`   rows before: ${event.beforeCount}`);
      lines.push(`   rows after: ${event.afterCount}`);
      if (event.skip !== undefined) {
        lines.push(`   skip: ${event.skip}`);
      }
      if (event.take !== undefined) {
        lines.push(`   take: ${event.take}`);
      }
      break;
    case "stitch_relation":
      lines.push(`   relation: ${event.parentModelName}.${event.relationFieldName}`);
      lines.push(`   child model: ${event.childModelName}`);
      lines.push(`   cardinality: ${event.cardinality}`);
      lines.push(`   parent rows: ${event.parentRowCount}`);
      lines.push(`   child rows: ${event.childRowCount}`);
      lines.push(`   join: ${formatRelationJoin(event)}`);
      break;
    case "materialize":
      lines.push(`   model: ${event.modelName}`);
      lines.push(`   rows: ${event.rowCount}`);
      lines.push(`   requested scalars: ${formatList(event.requestedScalarFields)}`);
      lines.push(`   relation fields: ${formatList(event.relationFieldNames)}`);
      break;
  }

  return lines;
}

function renderWriteStep(step: RootWriteStep): string[] {
  const lines = [
    `- ${step.modelName} -> ${formatSource(step.source)}`,
    `  action: ${step.action}`,
    `  requested scalars: ${formatList(step.requestedScalarFields)}`,
    `  projection: ${formatList(step.projection)}`,
  ];

  if (step.where) {
    lines.push(`  where: ${formatStructuredValue(step.where)}`);
  }

  if (step.data) {
    lines.push(`  data: ${formatStructuredValue(step.data)}`);
  }

  lines.push(
    `  required capabilities: ${formatWriteCapabilities(step.requiredCapabilities)}`,
  );

  return lines;
}

function formatTraceEventTitle(event: QueryExecutionTraceEvent): string {
  switch (event.kind) {
    case "fetch":
      return event.fetchKind === "root"
        ? `Fetch ${event.modelName}`
        : `Fetch ${event.modelName} for ${event.parentModelName}.${event.relationFieldName}`;
    case "filter_relation":
      return `Filter ${event.parentModelName} by relation ${event.relationFieldName}`;
    case "apply_root_ordering":
      return `Apply root ordering on ${event.modelName}`;
    case "apply_root_pagination":
      return `Apply root pagination on ${event.modelName}`;
    case "stitch_relation":
      return `Stitch ${event.parentModelName}.${event.relationFieldName}`;
    case "materialize":
      return `Materialize ${event.modelName}`;
  }
}

function formatSource(source: NormalizedSource): string {
  const sourceName = source.schema ? `${source.schema}.${source.name}` : source.name;
  return `${source.datasourceName} (${source.providerKind}/${source.provider} ${source.kind}:${sourceName})`;
}

function formatRelationCardinality(relation: QueryPlanRelationNode): string {
  const modifiers: string[] = [relation.cardinality];

  if (relation.nullable) {
    modifiers.push("nullable");
  }

  if (relation.crossSource) {
    modifiers.push("cross-source");
  }

  return modifiers.join(", ");
}

function formatRelationJoin(relation: {
  join: {
    parentFields: string[];
    targetFields: string[];
  };
}): string {
  return formatJoinFields(relation.join.parentFields, relation.join.targetFields);
}

function formatJoinFields(parentFields: string[], targetFields: string[]): string {
  return parentFields
    .map((field, index) => `${field} -> ${targetFields[index] ?? "?"}`)
    .join(", ");
}

function formatList(values: string[]): string {
  return values.length > 0 ? values.join(", ") : "(none)";
}

function formatCapabilities(requirements: QueryCapabilityRequirements): string {
  const capabilityNames = [
    requirements.equalityFilters ? "equality" : undefined,
    requirements.inFilters ? "in" : undefined,
    requirements.comparisonFilters ? "comparison" : undefined,
    requirements.ordering ? "ordering" : undefined,
    requirements.pagination ? "pagination" : undefined,
  ].filter((value): value is string => value !== undefined);

  return capabilityNames.length > 0 ? capabilityNames.join(", ") : "none";
}

function formatWriteCapabilities(requirements: WriteCapabilityRequirements): string {
  const capabilityNames = [
    requirements.createOne ? "createOne" : undefined,
    requirements.updateOne ? "updateOne" : undefined,
    requirements.deleteOne ? "deleteOne" : undefined,
    requirements.rootSelectionAfterWrite ? "rootSelectionAfterWrite" : undefined,
    requirements.embeddedWrites ? "embeddedWrites" : undefined,
    requirements.listReplacementWrites ? "listReplacementWrites" : undefined,
  ].filter((value): value is string => value !== undefined);

  return capabilityNames.length > 0 ? capabilityNames.join(", ") : "none";
}

function formatStructuredValue(value: unknown): string {
  if (value === undefined) {
    return "(none)";
  }

  return JSON.stringify(
    value,
    (_key, currentValue) => typeof currentValue === "bigint" ? `${currentValue}n` : currentValue,
  );
}
