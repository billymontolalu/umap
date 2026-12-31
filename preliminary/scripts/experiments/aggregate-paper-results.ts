import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import type { BaselineRecord } from "./run-baseline-tasks.ts";
import type { BenchmarkRecord } from "./run-benchmark-suite.ts";
import type { NegativeScalarValidationRecord } from "./run-negative-scalar-validation.ts";
import type { NegativeSchemaValidationRecord } from "./run-negative-schema-validation.ts";
import type { ScalarDifferentialRecord } from "./run-scalar-differential.ts";
import type { ValidationRecord } from "./run-bounded-validation.ts";
import type { ExperimentRunManifest } from "./run-artifacts.ts";

interface CliOptions {
  runId?: string | undefined;
  dir?: string | undefined;
}

interface ValidationOverview {
  runId: string;
  totalSamples: number;
  passedSamples: number;
  failedSamples: number;
  passRate: number;
  positiveSamples: number;
  positivePassed: number;
  positivePassRate: number;
  negativeSamples: number;
  negativePassed: number;
  negativePassRate: number;
  typeWitnessSamples: number;
  typeWitnessPassed: number;
  typeWitnessPassRate: number;
  avgDurationMs: number;
}

interface ValidationTaskSummary {
  taskId: string;
  title: string;
  expectedOutcome: "conforms" | "rejects";
  sampleCount: number;
  passedCount: number;
  failedCount: number;
  passRate: number;
  avgDurationMs: number;
}

interface ValidationSampleRow {
  sampleId: string;
  taskId: string;
  taskTitle: string;
  datasetId: string;
  schemaId: string;
  seed: number;
  expectedOutcome: ValidationRecord["expectedOutcome"];
  actualOutcome: ValidationRecord["actualOutcome"];
  pass: boolean;
  durationMs: number;
  typeWitnessPass: boolean | null;
  failureKind: string | null;
}

export interface AggregatedValidationRun {
  manifest: ExperimentRunManifest;
  records: ValidationRecord[];
  overview: ValidationOverview;
  taskSummaries: ValidationTaskSummary[];
  sampleRows: ValidationSampleRow[];
}

interface SchemaValidationOverview {
  runId: string;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  avgDurationMs: number;
}

interface SchemaValidationRow {
  sampleId: string;
  expectedBoundary: string;
  actualBoundary: string;
  pass: boolean;
  durationMs: number;
  failureKind: string | null;
  expectedDiagnosticCodes: string[];
  actualDiagnosticCodes: string[];
}

interface AggregatedSchemaValidationRun {
  manifest: ExperimentRunManifest;
  records: NegativeSchemaValidationRecord[];
  overview: SchemaValidationOverview;
  rows: SchemaValidationRow[];
}

interface ScalarDifferentialOverview {
  runId: string;
  totalSamples: number;
  passedSamples: number;
  failedSamples: number;
  passRate: number;
  avgDurationMs: number;
}

interface ScalarProviderSummary {
  providerKind: string;
  sampleCount: number;
  passedCount: number;
  failedCount: number;
  passRate: number;
  avgDurationMs: number;
}

interface AggregatedScalarDifferentialRun {
  manifest: ExperimentRunManifest;
  records: ScalarDifferentialRecord[];
  overview: ScalarDifferentialOverview;
  providerSummaries: ScalarProviderSummary[];
}

interface NegativeScalarValidationOverview {
  runId: string;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  avgDurationMs: number;
}

interface NegativeScalarProviderSummary {
  providerKind: string;
  caseCount: number;
  passedCount: number;
  failedCount: number;
  passRate: number;
  avgDurationMs: number;
}

interface NegativeScalarValidationRow {
  sampleId: string;
  providerKind: string;
  expectedOutcome: string;
  actualOutcome: string;
  expectedDiagnosticCode: string;
  actualDiagnosticCode: string | null;
  pass: boolean;
  durationMs: number;
  failureKind: string | null;
}

interface AggregatedNegativeScalarValidationRun {
  manifest: ExperimentRunManifest;
  records: NegativeScalarValidationRecord[];
  overview: NegativeScalarValidationOverview;
  providerSummaries: NegativeScalarProviderSummary[];
  rows: NegativeScalarValidationRow[];
}

interface BenchmarkOverview {
  runId: string;
  totalRuns: number;
  scenarioCount: number;
  avgTotalDurationMs: number;
  avgConnectorDurationMs: number;
  avgExecutorOverheadMs: number;
  avgRootFetchCount: number;
  avgRelationFetchCount: number;
}

interface BenchmarkScenarioSummary {
  workloadId: BenchmarkRecord["workloadId"];
  scenarioId: string;
  runCount: number;
  resultCount: number;
  totalAvgMs: number;
  totalP50Ms: number;
  totalP95Ms: number;
  connectorAvgMs: number;
  connectorP95Ms: number;
  executorAvgMs: number;
  executorP95Ms: number;
  avgRootFetchCount: number;
  avgRelationFetchCount: number;
}

interface AggregatedBenchmarkRun {
  manifest: ExperimentRunManifest;
  records: BenchmarkRecord[];
  overview: BenchmarkOverview;
  scenarioSummaries: BenchmarkScenarioSummary[];
}

interface BaselineOverview {
  runId: string;
  totalTasks: number;
  passedTasks: number;
  failedTasks: number;
  passRate: number;
  avgGlueLoc: number;
  avgDurationMs: number;
}

interface BaselineTaskSummary {
  baselineId: string;
  taskId: string;
  datasetId: string;
  supportedCount: number;
  passCount: number;
  failCount: number;
  avgGlueLoc: number;
  avgRuntimeDefectCount: number;
  avgDurationMs: number;
}

interface AggregatedBaselineRun {
  manifest: ExperimentRunManifest;
  records: BaselineRecord[];
  overview: BaselineOverview;
  taskSummaries: BaselineTaskSummary[];
}

interface OverviewRow {
  suite: string;
  metric: string;
  value: string;
}

export interface AggregatedExperimentRun {
  manifest: ExperimentRunManifest;
  validation?: AggregatedValidationRun | undefined;
  schemaValidation?: AggregatedSchemaValidationRun | undefined;
  scalarDifferential?: AggregatedScalarDifferentialRun | undefined;
  negativeScalarValidation?: AggregatedNegativeScalarValidationRun | undefined;
  benchmark?: AggregatedBenchmarkRun | undefined;
  baseline?: AggregatedBaselineRun | undefined;
  overviewRows: OverviewRow[];
}

async function main() {
  const options = parseCliOptions(process.argv.slice(2));
  const rootDir = resolveRunDirectory(options);
  const aggregated = aggregateExperimentRun(rootDir);
  const summaryDir = resolve(rootDir, "summary");

  mkdirSync(summaryDir, { recursive: true });
  writeFileSync(
    resolve(summaryDir, "tables.csv"),
    renderExperimentOverviewCsv(aggregated),
    "utf8",
  );
  writeFileSync(
    resolve(summaryDir, "tables.md"),
    renderExperimentSummaryMarkdown(aggregated),
    "utf8",
  );

  if (aggregated.validation) {
    writeFileSync(
      resolve(summaryDir, "validation-samples.csv"),
      renderValidationSampleCsv(aggregated.validation),
      "utf8",
    );
  }

  if (aggregated.schemaValidation) {
    writeFileSync(
      resolve(summaryDir, "schema-validation.csv"),
      renderSchemaValidationCsv(aggregated.schemaValidation),
      "utf8",
    );
  }

  if (aggregated.scalarDifferential) {
    writeFileSync(
      resolve(summaryDir, "scalar-differential.csv"),
      renderScalarDifferentialCsv(aggregated.scalarDifferential),
      "utf8",
    );
  }

  if (aggregated.negativeScalarValidation) {
    writeFileSync(
      resolve(summaryDir, "negative-scalar-validation.csv"),
      renderNegativeScalarValidationCsv(aggregated.negativeScalarValidation),
      "utf8",
    );
  }

  if (aggregated.benchmark) {
    writeFileSync(
      resolve(summaryDir, "benchmark-runs.csv"),
      renderBenchmarkRunsCsv(aggregated.benchmark),
      "utf8",
    );
    writeFileSync(
      resolve(summaryDir, "benchmark-scenarios.csv"),
      renderBenchmarkScenarioCsv(aggregated.benchmark),
      "utf8",
    );
  }

  if (aggregated.baseline) {
    writeFileSync(
      resolve(summaryDir, "baseline-records.csv"),
      renderBaselineRecordsCsv(aggregated.baseline),
      "utf8",
    );
  }

  console.log(
    JSON.stringify(
      {
        runId: aggregated.manifest.runId,
        summaryDir,
        suites: aggregated.overviewRows
          .map((row) => row.suite)
          .filter((value, index, items) => items.indexOf(value) === index),
        overviewMetricCount: aggregated.overviewRows.length,
      },
      null,
      2,
    ),
  );
}

export function aggregateExperimentRun(rootDir: string): AggregatedExperimentRun {
  const manifest = readJsonFile<ExperimentRunManifest>(resolve(rootDir, "manifest.json"));
  const validation = hasFile(rootDir, "validation.ndjson")
    ? aggregateValidationRun(rootDir)
    : undefined;
  const schemaValidation = hasFile(rootDir, "schema-validation.ndjson")
    ? aggregateSchemaValidationRun(rootDir)
    : undefined;
  const scalarDifferential = hasFile(rootDir, "scalar-differential.ndjson")
    ? aggregateScalarDifferentialRun(rootDir)
    : undefined;
  const negativeScalarValidation = hasFile(rootDir, "negative-scalar-validation.ndjson")
    ? aggregateNegativeScalarValidationRun(rootDir)
    : undefined;
  const benchmark = hasFile(rootDir, "benchmark.ndjson")
    ? aggregateBenchmarkRun(rootDir)
    : undefined;
  const baseline = hasFile(rootDir, "baseline.ndjson")
    ? aggregateBaselineRun(rootDir)
    : undefined;

  if (
    !validation &&
    !schemaValidation &&
    !scalarDifferential &&
    !negativeScalarValidation &&
    !benchmark &&
    !baseline
  ) {
    throw new Error(`Tidak ada artifact yang bisa diagregasi di "${rootDir}".`);
  }

  const overviewRows: OverviewRow[] = [];

  if (validation) {
    overviewRows.push(
      { suite: "validation", metric: "totalSamples", value: String(validation.overview.totalSamples) },
      { suite: "validation", metric: "passedSamples", value: String(validation.overview.passedSamples) },
      { suite: "validation", metric: "passRate", value: formatPercent(validation.overview.passRate) },
      { suite: "validation", metric: "typeWitnessPassRate", value: formatPercent(validation.overview.typeWitnessPassRate) },
    );
  }

  if (schemaValidation) {
    overviewRows.push(
      { suite: "schemaValidation", metric: "totalCases", value: String(schemaValidation.overview.totalCases) },
      { suite: "schemaValidation", metric: "passedCases", value: String(schemaValidation.overview.passedCases) },
      { suite: "schemaValidation", metric: "passRate", value: formatPercent(schemaValidation.overview.passRate) },
    );
  }

  if (scalarDifferential) {
    overviewRows.push(
      { suite: "scalarDifferential", metric: "totalSamples", value: String(scalarDifferential.overview.totalSamples) },
      { suite: "scalarDifferential", metric: "passedSamples", value: String(scalarDifferential.overview.passedSamples) },
      { suite: "scalarDifferential", metric: "passRate", value: formatPercent(scalarDifferential.overview.passRate) },
    );
  }

  if (negativeScalarValidation) {
    overviewRows.push(
      { suite: "negativeScalarValidation", metric: "totalCases", value: String(negativeScalarValidation.overview.totalCases) },
      { suite: "negativeScalarValidation", metric: "passedCases", value: String(negativeScalarValidation.overview.passedCases) },
      { suite: "negativeScalarValidation", metric: "passRate", value: formatPercent(negativeScalarValidation.overview.passRate) },
    );
  }

  if (benchmark) {
    overviewRows.push(
      { suite: "benchmark", metric: "totalRuns", value: String(benchmark.overview.totalRuns) },
      { suite: "benchmark", metric: "scenarioCount", value: String(benchmark.overview.scenarioCount) },
      { suite: "benchmark", metric: "avgTotalDurationMs", value: benchmark.overview.avgTotalDurationMs.toFixed(3) },
      { suite: "benchmark", metric: "avgExecutorOverheadMs", value: benchmark.overview.avgExecutorOverheadMs.toFixed(3) },
    );
  }

  if (baseline) {
    overviewRows.push(
      { suite: "baseline", metric: "totalTasks", value: String(baseline.overview.totalTasks) },
      { suite: "baseline", metric: "passedTasks", value: String(baseline.overview.passedTasks) },
      { suite: "baseline", metric: "passRate", value: formatPercent(baseline.overview.passRate) },
      { suite: "baseline", metric: "avgGlueLoc", value: baseline.overview.avgGlueLoc.toFixed(3) },
    );
  }

  return {
    manifest,
    validation,
    schemaValidation,
    scalarDifferential,
    negativeScalarValidation,
    benchmark,
    baseline,
    overviewRows,
  };
}

export function aggregateValidationRun(rootDir: string): AggregatedValidationRun {
  const manifest = readJsonFile<ExperimentRunManifest>(resolve(rootDir, "manifest.json"));
  const records = readNdjsonFile<ValidationRecord>(resolve(rootDir, "validation.ndjson"));
  const taskById = new Map(
    manifest.tasks.map((task) => [task.taskId, task] as const),
  );
  const sampleRows = records.map((record) => {
    const task = taskById.get(record.queryId);

    return {
      sampleId: record.sampleId,
      taskId: record.queryId,
      taskTitle: task?.title ?? record.queryId,
      datasetId: record.datasetId,
      schemaId: record.schemaId,
      seed: record.seed,
      expectedOutcome: record.expectedOutcome,
      actualOutcome: record.actualOutcome,
      pass: record.pass,
      durationMs: record.durationMs,
      typeWitnessPass:
        typeof record.typeWitnessPass === "boolean" ? record.typeWitnessPass : null,
      failureKind: record.failureKind,
    } satisfies ValidationSampleRow;
  });

  return {
    manifest,
    records,
    overview: buildValidationOverview(manifest.runId, records),
    taskSummaries: buildValidationTaskSummaries(sampleRows, taskById),
    sampleRows,
  };
}

export function aggregateSchemaValidationRun(rootDir: string): AggregatedSchemaValidationRun {
  const manifest = readJsonFile<ExperimentRunManifest>(resolve(rootDir, "manifest.json"));
  const records = readNdjsonFile<NegativeSchemaValidationRecord>(
    resolve(rootDir, "schema-validation.ndjson"),
  );
  const rows = records.map((record) => ({
    sampleId: record.sampleId,
    expectedBoundary: record.expectedBoundary,
    actualBoundary: record.actualBoundary,
    pass: record.pass,
    durationMs: record.durationMs,
    failureKind: record.failureKind,
    expectedDiagnosticCodes: record.expectedDiagnosticCodes,
    actualDiagnosticCodes: record.actualDiagnosticCodes,
  }));

  const totalCases = records.length;
  const passedCases = records.filter((record) => record.pass).length;

  return {
    manifest,
    records,
    overview: {
      runId: manifest.runId,
      totalCases,
      passedCases,
      failedCases: totalCases - passedCases,
      passRate: ratio(passedCases, totalCases),
      avgDurationMs: average(records.map((record) => record.durationMs)),
    },
    rows,
  };
}

export function aggregateScalarDifferentialRun(
  rootDir: string,
): AggregatedScalarDifferentialRun {
  const manifest = readJsonFile<ExperimentRunManifest>(resolve(rootDir, "manifest.json"));
  const records = readNdjsonFile<ScalarDifferentialRecord>(
    resolve(rootDir, "scalar-differential.ndjson"),
  );
  const totalSamples = records.length;
  const passedSamples = records.filter((record) => record.pass).length;
  const providerSummaries = Array.from(
    groupBy(records, (record) => record.providerKind).entries(),
  )
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([providerKind, items]) => {
      const passedCount = items.filter((record) => record.pass).length;

      return {
        providerKind,
        sampleCount: items.length,
        passedCount,
        failedCount: items.length - passedCount,
        passRate: ratio(passedCount, items.length),
        avgDurationMs: average(items.map((record) => record.durationMs)),
      } satisfies ScalarProviderSummary;
    });

  return {
    manifest,
    records,
    overview: {
      runId: manifest.runId,
      totalSamples,
      passedSamples,
      failedSamples: totalSamples - passedSamples,
      passRate: ratio(passedSamples, totalSamples),
      avgDurationMs: average(records.map((record) => record.durationMs)),
    },
    providerSummaries,
  };
}

export function aggregateNegativeScalarValidationRun(
  rootDir: string,
): AggregatedNegativeScalarValidationRun {
  const manifest = readJsonFile<ExperimentRunManifest>(resolve(rootDir, "manifest.json"));
  const records = readNdjsonFile<NegativeScalarValidationRecord>(
    resolve(rootDir, "negative-scalar-validation.ndjson"),
  );
  const totalCases = records.length;
  const passedCases = records.filter((record) => record.pass).length;
  const providerSummaries = Array.from(
    groupBy(records, (record) => record.providerKind).entries(),
  )
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([providerKind, items]) => {
      const passedCount = items.filter((record) => record.pass).length;

      return {
        providerKind,
        caseCount: items.length,
        passedCount,
        failedCount: items.length - passedCount,
        passRate: ratio(passedCount, items.length),
        avgDurationMs: average(items.map((record) => record.durationMs)),
      } satisfies NegativeScalarProviderSummary;
    });
  const rows = records.map((record) => ({
    sampleId: record.sampleId,
    providerKind: record.providerKind,
    expectedOutcome: record.expectedOutcome,
    actualOutcome: record.actualOutcome,
    expectedDiagnosticCode: record.expectedDiagnosticCode,
    actualDiagnosticCode: record.actualDiagnosticCode,
    pass: record.pass,
    durationMs: record.durationMs,
    failureKind: record.failureKind,
  }));

  return {
    manifest,
    records,
    overview: {
      runId: manifest.runId,
      totalCases,
      passedCases,
      failedCases: totalCases - passedCases,
      passRate: ratio(passedCases, totalCases),
      avgDurationMs: average(records.map((record) => record.durationMs)),
    },
    providerSummaries,
    rows,
  };
}

export function aggregateBenchmarkRun(rootDir: string): AggregatedBenchmarkRun {
  const manifest = readJsonFile<ExperimentRunManifest>(resolve(rootDir, "manifest.json"));
  const records = readNdjsonFile<BenchmarkRecord>(resolve(rootDir, "benchmark.ndjson"));
  const scenarioSummaries = Array.from(
    groupBy(records, (record) => `${record.workloadId}:${record.scenarioId}`).entries(),
  )
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, items]) => {
      const [workloadId, scenarioId] = key.split(":");
      return buildBenchmarkScenarioSummary(
        workloadId === "W6" ? "W6" : "W2",
        scenarioId ?? "unknown",
        items,
      );
    });

  return {
    manifest,
    records,
    overview: {
      runId: manifest.runId,
      totalRuns: records.length,
      scenarioCount: scenarioSummaries.length,
      avgTotalDurationMs: average(records.map((record) => record.totalDurationMs)),
      avgConnectorDurationMs: average(records.map((record) => record.connectorDurationMs)),
      avgExecutorOverheadMs: average(records.map((record) => record.executorOverheadMs)),
      avgRootFetchCount: average(records.map((record) => record.rootFetchCount)),
      avgRelationFetchCount: average(records.map((record) => record.relationFetchCount)),
    },
    scenarioSummaries,
  };
}

export function aggregateBaselineRun(rootDir: string): AggregatedBaselineRun {
  const manifest = readJsonFile<ExperimentRunManifest>(resolve(rootDir, "manifest.json"));
  const records = readNdjsonFile<BaselineRecord>(resolve(rootDir, "baseline.ndjson"));
  const passedTasks = records.filter((record) => record.pass).length;
  const taskSummaries = Array.from(
    groupBy(records, (record) => `${record.baselineId}:${record.taskId}`).entries(),
  )
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, items]) => {
      const [baselineId, taskId] = key.split(":");
      const passCount = items.filter((record) => record.pass).length;
      const supportedCount = items.filter((record) => record.supported).length;

      return {
        baselineId: baselineId ?? "unknown",
        taskId: taskId ?? "unknown",
        datasetId: items[0]?.datasetId ?? "unknown",
        supportedCount,
        passCount,
        failCount: items.length - passCount,
        avgGlueLoc: average(items.map((record) => record.glueLoc)),
        avgRuntimeDefectCount: average(items.map((record) => record.runtimeDefectCount)),
        avgDurationMs: average(items.map((record) => record.totalDurationMs)),
      } satisfies BaselineTaskSummary;
    });

  return {
    manifest,
    records,
    overview: {
      runId: manifest.runId,
      totalTasks: records.length,
      passedTasks,
      failedTasks: records.length - passedTasks,
      passRate: ratio(passedTasks, records.length),
      avgGlueLoc: average(records.map((record) => record.glueLoc)),
      avgDurationMs: average(records.map((record) => record.totalDurationMs)),
    },
    taskSummaries,
  };
}

export function renderExperimentOverviewCsv(aggregated: AggregatedExperimentRun): string {
  const header = ["suite", "metric", "value"];
  const rows = aggregated.overviewRows.map((row) => [row.suite, row.metric, row.value]);

  return [header, ...rows].map(renderCsvRow).join("\n") + "\n";
}

export function renderExperimentSummaryMarkdown(
  aggregated: AggregatedExperimentRun,
): string {
  const lines: string[] = [];

  lines.push("# Experiment Summary");
  lines.push("");
  lines.push(`Run ID: \`${aggregated.manifest.runId}\``);
  lines.push("");
  lines.push("## Overview");
  lines.push("");
  lines.push("| Suite | Metric | Value |");
  lines.push("| --- | --- | ---: |");
  for (const row of aggregated.overviewRows) {
    lines.push(`| ${row.suite} | ${row.metric} | ${escapePipe(row.value)} |`);
  }

  if (aggregated.validation) {
    lines.push(...renderValidationSectionMarkdown(aggregated.validation));
  }
  if (aggregated.schemaValidation) {
    lines.push(...renderSchemaValidationSectionMarkdown(aggregated.schemaValidation));
  }
  if (aggregated.scalarDifferential) {
    lines.push(...renderScalarDifferentialSectionMarkdown(aggregated.scalarDifferential));
  }
  if (aggregated.negativeScalarValidation) {
    lines.push(...renderNegativeScalarValidationSectionMarkdown(aggregated.negativeScalarValidation));
  }
  if (aggregated.benchmark) {
    lines.push(...renderBenchmarkSectionMarkdown(aggregated.benchmark));
  }
  if (aggregated.baseline) {
    lines.push(...renderBaselineSectionMarkdown(aggregated.baseline));
  }

  lines.push("");
  return lines.join("\n");
}

export function renderValidationSampleCsv(
  aggregated: AggregatedValidationRun,
): string {
  const header = [
    "sampleId",
    "taskId",
    "taskTitle",
    "datasetId",
    "schemaId",
    "seed",
    "expectedOutcome",
    "actualOutcome",
    "pass",
    "durationMs",
    "typeWitnessPass",
    "failureKind",
  ];
  const rows = aggregated.sampleRows.map((row) => [
    row.sampleId,
    row.taskId,
    row.taskTitle,
    row.datasetId,
    row.schemaId,
    String(row.seed),
    row.expectedOutcome,
    row.actualOutcome,
    row.pass ? "true" : "false",
    row.durationMs.toFixed(3),
    row.typeWitnessPass === null ? "" : row.typeWitnessPass ? "true" : "false",
    row.failureKind ?? "",
  ]);

  return [header, ...rows].map(renderCsvRow).join("\n") + "\n";
}

export function renderValidationSummaryMarkdown(
  aggregated: AggregatedValidationRun,
): string {
  return [
    "# Validation Summary",
    ...renderValidationSectionMarkdown(aggregated).slice(1),
    "",
  ].join("\n");
}

export function renderSchemaValidationCsv(
  aggregated: AggregatedSchemaValidationRun,
): string {
  const header = [
    "sampleId",
    "expectedBoundary",
    "actualBoundary",
    "pass",
    "durationMs",
    "failureKind",
    "expectedDiagnosticCodes",
    "actualDiagnosticCodes",
  ];
  const rows = aggregated.rows.map((row) => [
    row.sampleId,
    row.expectedBoundary,
    row.actualBoundary,
    row.pass ? "true" : "false",
    row.durationMs.toFixed(3),
    row.failureKind ?? "",
    row.expectedDiagnosticCodes.join("|"),
    row.actualDiagnosticCodes.join("|"),
  ]);

  return [header, ...rows].map(renderCsvRow).join("\n") + "\n";
}

export function renderScalarDifferentialCsv(
  aggregated: AggregatedScalarDifferentialRun,
): string {
  const header = [
    "sampleId",
    "providerKind",
    "scalarType",
    "expectedNormalizedValue",
    "actualNormalizedValue",
    "pass",
    "durationMs",
    "failureKind",
  ];
  const rows = aggregated.records.map((record) => [
    record.sampleId,
    record.providerKind,
    record.scalarType,
    record.expectedNormalizedValue,
    record.actualNormalizedValue ?? "",
    record.pass ? "true" : "false",
    record.durationMs.toFixed(3),
    record.failureKind ?? "",
  ]);

  return [header, ...rows].map(renderCsvRow).join("\n") + "\n";
}

export function renderNegativeScalarValidationCsv(
  aggregated: AggregatedNegativeScalarValidationRun,
): string {
  const header = [
    "sampleId",
    "providerKind",
    "expectedOutcome",
    "actualOutcome",
    "expectedDiagnosticCode",
    "actualDiagnosticCode",
    "pass",
    "durationMs",
    "failureKind",
  ];
  const rows = aggregated.rows.map((row) => [
    row.sampleId,
    row.providerKind,
    row.expectedOutcome,
    row.actualOutcome,
    row.expectedDiagnosticCode,
    row.actualDiagnosticCode ?? "",
    row.pass ? "true" : "false",
    row.durationMs.toFixed(3),
    row.failureKind ?? "",
  ]);

  return [header, ...rows].map(renderCsvRow).join("\n") + "\n";
}

export function renderBenchmarkRunsCsv(aggregated: AggregatedBenchmarkRun): string {
  const header = [
    "scenarioId",
    "iteration",
    "seed",
    "resultCount",
    "totalDurationMs",
    "connectorDurationMs",
    "executorOverheadMs",
    "rootFetchCount",
    "relationFetchCount",
  ];
  const rows = aggregated.records.map((record) => [
    record.scenarioId,
    String(record.iteration),
    String(record.seed),
    String(record.resultCount),
    record.totalDurationMs.toFixed(3),
    record.connectorDurationMs.toFixed(3),
    record.executorOverheadMs.toFixed(3),
    String(record.rootFetchCount),
    String(record.relationFetchCount),
  ]);

  return [header, ...rows].map(renderCsvRow).join("\n") + "\n";
}

export function renderBenchmarkScenarioCsv(
  aggregated: AggregatedBenchmarkRun,
): string {
  const header = [
    "scenarioId",
    "runCount",
    "resultCount",
    "totalAvgMs",
    "totalP50Ms",
    "totalP95Ms",
    "connectorAvgMs",
    "connectorP95Ms",
    "executorAvgMs",
    "executorP95Ms",
    "avgRootFetchCount",
    "avgRelationFetchCount",
  ];
  const rows = aggregated.scenarioSummaries.map((row) => [
    row.scenarioId,
    String(row.runCount),
    String(row.resultCount),
    row.totalAvgMs.toFixed(3),
    row.totalP50Ms.toFixed(3),
    row.totalP95Ms.toFixed(3),
    row.connectorAvgMs.toFixed(3),
    row.connectorP95Ms.toFixed(3),
    row.executorAvgMs.toFixed(3),
    row.executorP95Ms.toFixed(3),
    row.avgRootFetchCount.toFixed(3),
    row.avgRelationFetchCount.toFixed(3),
  ]);

  return [header, ...rows].map(renderCsvRow).join("\n") + "\n";
}

export function renderBaselineRecordsCsv(aggregated: AggregatedBaselineRun): string {
  const header = [
    "baselineId",
    "taskId",
    "datasetId",
    "seed",
    "supported",
    "pass",
    "glueLoc",
    "runtimeDefectCount",
    "preExecutionMismatchCount",
    "totalDurationMs",
    "notes",
  ];
  const rows = aggregated.records.map((record) => [
    record.baselineId,
    record.taskId,
    record.datasetId,
    String(record.seed),
    record.supported ? "true" : "false",
    record.pass ? "true" : "false",
    String(record.glueLoc),
    String(record.runtimeDefectCount),
    String(record.preExecutionMismatchCount),
    record.totalDurationMs.toFixed(3),
    record.notes,
  ]);

  return [header, ...rows].map(renderCsvRow).join("\n") + "\n";
}

function renderValidationSectionMarkdown(
  aggregated: AggregatedValidationRun,
): string[] {
  const lines: string[] = [];

  lines.push("");
  lines.push("## Validation");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | ---: |");
  lines.push(`| Total samples | ${aggregated.overview.totalSamples} |`);
  lines.push(`| Passed samples | ${aggregated.overview.passedSamples} |`);
  lines.push(`| Failed samples | ${aggregated.overview.failedSamples} |`);
  lines.push(`| Pass rate | ${formatPercent(aggregated.overview.passRate)} |`);
  lines.push(`| Positive pass rate | ${formatPercent(aggregated.overview.positivePassRate)} |`);
  lines.push(`| Negative pass rate | ${formatPercent(aggregated.overview.negativePassRate)} |`);
  lines.push(`| Type witness pass rate | ${formatPercent(aggregated.overview.typeWitnessPassRate)} |`);
  lines.push(`| Avg duration (ms) | ${aggregated.overview.avgDurationMs.toFixed(3)} |`);
  lines.push("");
  lines.push("| Task | Expected | Samples | Passed | Failed | Pass rate | Avg duration (ms) |");
  lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: |");
  for (const task of aggregated.taskSummaries) {
    lines.push(
      `| ${task.taskId} (${escapePipe(task.title)}) | ${task.expectedOutcome} | ${task.sampleCount} | ${task.passedCount} | ${task.failedCount} | ${formatPercent(task.passRate)} | ${task.avgDurationMs.toFixed(3)} |`,
    );
  }

  return lines;
}

function renderSchemaValidationSectionMarkdown(
  aggregated: AggregatedSchemaValidationRun,
): string[] {
  const lines: string[] = [];

  lines.push("");
  lines.push("## Schema Validation");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | ---: |");
  lines.push(`| Total cases | ${aggregated.overview.totalCases} |`);
  lines.push(`| Passed cases | ${aggregated.overview.passedCases} |`);
  lines.push(`| Failed cases | ${aggregated.overview.failedCases} |`);
  lines.push(`| Pass rate | ${formatPercent(aggregated.overview.passRate)} |`);
  lines.push(`| Avg duration (ms) | ${aggregated.overview.avgDurationMs.toFixed(3)} |`);

  const failures = aggregated.rows.filter((row) => !row.pass);
  if (failures.length > 0) {
    lines.push("");
    lines.push("| Case | Expected boundary | Actual boundary | Failure |");
    lines.push("| --- | --- | --- | --- |");
    for (const row of failures) {
      lines.push(
        `| ${row.sampleId} | ${row.expectedBoundary} | ${row.actualBoundary} | ${escapePipe(row.failureKind ?? "")} |`,
      );
    }
  }

  return lines;
}

function renderScalarDifferentialSectionMarkdown(
  aggregated: AggregatedScalarDifferentialRun,
): string[] {
  const lines: string[] = [];

  lines.push("");
  lines.push("## Scalar Differential");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | ---: |");
  lines.push(`| Total samples | ${aggregated.overview.totalSamples} |`);
  lines.push(`| Passed samples | ${aggregated.overview.passedSamples} |`);
  lines.push(`| Failed samples | ${aggregated.overview.failedSamples} |`);
  lines.push(`| Pass rate | ${formatPercent(aggregated.overview.passRate)} |`);
  lines.push(`| Avg duration (ms) | ${aggregated.overview.avgDurationMs.toFixed(3)} |`);
  lines.push("");
  lines.push("| Provider | Samples | Passed | Failed | Pass rate | Avg duration (ms) |");
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: |");
  for (const provider of aggregated.providerSummaries) {
    lines.push(
      `| ${provider.providerKind} | ${provider.sampleCount} | ${provider.passedCount} | ${provider.failedCount} | ${formatPercent(provider.passRate)} | ${provider.avgDurationMs.toFixed(3)} |`,
    );
  }

  return lines;
}

function renderNegativeScalarValidationSectionMarkdown(
  aggregated: AggregatedNegativeScalarValidationRun,
): string[] {
  const lines: string[] = [];

  lines.push("");
  lines.push("## Negative Scalar Validation");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | ---: |");
  lines.push(`| Total cases | ${aggregated.overview.totalCases} |`);
  lines.push(`| Passed cases | ${aggregated.overview.passedCases} |`);
  lines.push(`| Failed cases | ${aggregated.overview.failedCases} |`);
  lines.push(`| Pass rate | ${formatPercent(aggregated.overview.passRate)} |`);
  lines.push(`| Avg duration (ms) | ${aggregated.overview.avgDurationMs.toFixed(3)} |`);
  lines.push("");
  lines.push("| Provider | Cases | Passed | Failed | Pass rate | Avg duration (ms) |");
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: |");
  for (const provider of aggregated.providerSummaries) {
    lines.push(
      `| ${provider.providerKind} | ${provider.caseCount} | ${provider.passedCount} | ${provider.failedCount} | ${formatPercent(provider.passRate)} | ${provider.avgDurationMs.toFixed(3)} |`,
    );
  }

  const failures = aggregated.rows.filter((row) => !row.pass);
  if (failures.length > 0) {
    lines.push("");
    lines.push("| Case | Provider | Expected code | Actual code | Failure |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const row of failures) {
      lines.push(
        `| ${row.sampleId} | ${row.providerKind} | ${row.expectedDiagnosticCode} | ${row.actualDiagnosticCode ?? ""} | ${escapePipe(row.failureKind ?? "")} |`,
      );
    }
  }

  return lines;
}

function renderBenchmarkSectionMarkdown(
  aggregated: AggregatedBenchmarkRun,
): string[] {
  const lines: string[] = [];

  lines.push("");
  lines.push("## Benchmark");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | ---: |");
  lines.push(`| Total runs | ${aggregated.overview.totalRuns} |`);
  lines.push(`| Scenario count | ${aggregated.overview.scenarioCount} |`);
  lines.push(`| Avg total duration (ms) | ${aggregated.overview.avgTotalDurationMs.toFixed(3)} |`);
  lines.push(`| Avg connector duration (ms) | ${aggregated.overview.avgConnectorDurationMs.toFixed(3)} |`);
  lines.push(`| Avg executor overhead (ms) | ${aggregated.overview.avgExecutorOverheadMs.toFixed(3)} |`);
  lines.push(`| Avg root fetch count | ${aggregated.overview.avgRootFetchCount.toFixed(3)} |`);
  lines.push(`| Avg relation fetch count | ${aggregated.overview.avgRelationFetchCount.toFixed(3)} |`);
  lines.push("");
  lines.push("| Workload | Scenario | Runs | Result rows | Total avg (ms) | Total p50 (ms) | Total p95 (ms) | Executor avg (ms) | Executor p95 (ms) |");
  lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const scenario of aggregated.scenarioSummaries) {
    lines.push(
      `| ${scenario.workloadId} | ${scenario.scenarioId} | ${scenario.runCount} | ${scenario.resultCount} | ${scenario.totalAvgMs.toFixed(3)} | ${scenario.totalP50Ms.toFixed(3)} | ${scenario.totalP95Ms.toFixed(3)} | ${scenario.executorAvgMs.toFixed(3)} | ${scenario.executorP95Ms.toFixed(3)} |`,
    );
  }

  return lines;
}

function renderBaselineSectionMarkdown(
  aggregated: AggregatedBaselineRun,
): string[] {
  const lines: string[] = [];

  lines.push("");
  lines.push("## Baseline");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | ---: |");
  lines.push(`| Total tasks | ${aggregated.overview.totalTasks} |`);
  lines.push(`| Passed tasks | ${aggregated.overview.passedTasks} |`);
  lines.push(`| Failed tasks | ${aggregated.overview.failedTasks} |`);
  lines.push(`| Pass rate | ${formatPercent(aggregated.overview.passRate)} |`);
  lines.push(`| Avg glue LOC | ${aggregated.overview.avgGlueLoc.toFixed(3)} |`);
  lines.push(`| Avg duration (ms) | ${aggregated.overview.avgDurationMs.toFixed(3)} |`);
  lines.push("");
  lines.push("| Baseline | Task | Dataset | Supported | Passed | Avg glue LOC | Avg defects | Avg duration (ms) |");
  lines.push("| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |");
  for (const task of aggregated.taskSummaries) {
    lines.push(
      `| ${task.baselineId} | ${task.taskId} | ${task.datasetId} | ${task.supportedCount} | ${task.passCount} | ${task.avgGlueLoc.toFixed(3)} | ${task.avgRuntimeDefectCount.toFixed(3)} | ${task.avgDurationMs.toFixed(3)} |`,
    );
  }

  return lines;
}

function buildValidationOverview(
  runId: string,
  records: ValidationRecord[],
): ValidationOverview {
  const totalSamples = records.length;
  const passedSamples = records.filter((record) => record.pass).length;
  const failedSamples = totalSamples - passedSamples;
  const positiveRecords = records.filter((record) => record.expectedOutcome === "conforms");
  const negativeRecords = records.filter((record) => record.expectedOutcome === "rejects");
  const typeWitnessRecords = records.filter(
    (record) => typeof record.typeWitnessPass === "boolean",
  );

  return {
    runId,
    totalSamples,
    passedSamples,
    failedSamples,
    passRate: ratio(passedSamples, totalSamples),
    positiveSamples: positiveRecords.length,
    positivePassed: positiveRecords.filter((record) => record.pass).length,
    positivePassRate: ratio(
      positiveRecords.filter((record) => record.pass).length,
      positiveRecords.length,
    ),
    negativeSamples: negativeRecords.length,
    negativePassed: negativeRecords.filter((record) => record.pass).length,
    negativePassRate: ratio(
      negativeRecords.filter((record) => record.pass).length,
      negativeRecords.length,
    ),
    typeWitnessSamples: typeWitnessRecords.length,
    typeWitnessPassed: typeWitnessRecords.filter((record) => record.typeWitnessPass).length,
    typeWitnessPassRate: ratio(
      typeWitnessRecords.filter((record) => record.typeWitnessPass).length,
      typeWitnessRecords.length,
    ),
    avgDurationMs:
      totalSamples === 0
        ? 0
        : records.reduce((sum, record) => sum + record.durationMs, 0) / totalSamples,
  };
}

function buildValidationTaskSummaries(
  rows: ValidationSampleRow[],
  taskById: Map<string, ExperimentRunManifest["tasks"][number]>,
): ValidationTaskSummary[] {
  const grouped = groupBy(rows, (row) => row.taskId);

  return Array.from(grouped.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([taskId, taskRows]) => {
      const task = taskById.get(taskId);
      const passedCount = taskRows.filter((row) => row.pass).length;

      return {
        taskId,
        title: task?.title ?? taskId,
        expectedOutcome: task?.expectedOutcome ?? taskRows[0]!.expectedOutcome,
        sampleCount: taskRows.length,
        passedCount,
        failedCount: taskRows.length - passedCount,
        passRate: ratio(passedCount, taskRows.length),
        avgDurationMs:
          taskRows.reduce((sum, row) => sum + row.durationMs, 0) / taskRows.length,
      };
    });
}

function buildBenchmarkScenarioSummary(
  workloadId: BenchmarkRecord["workloadId"],
  scenarioId: string,
  records: BenchmarkRecord[],
): BenchmarkScenarioSummary {
  return {
    workloadId,
    scenarioId,
    runCount: records.length,
    resultCount: records[0]?.resultCount ?? 0,
    totalAvgMs: average(records.map((record) => record.totalDurationMs)),
    totalP50Ms: percentile(records.map((record) => record.totalDurationMs), 0.5),
    totalP95Ms: percentile(records.map((record) => record.totalDurationMs), 0.95),
    connectorAvgMs: average(records.map((record) => record.connectorDurationMs)),
    connectorP95Ms: percentile(records.map((record) => record.connectorDurationMs), 0.95),
    executorAvgMs: average(records.map((record) => record.executorOverheadMs)),
    executorP95Ms: percentile(records.map((record) => record.executorOverheadMs), 0.95),
    avgRootFetchCount: average(records.map((record) => record.rootFetchCount)),
    avgRelationFetchCount: average(records.map((record) => record.relationFetchCount)),
  };
}

function hasFile(rootDir: string, relativePath: string): boolean {
  return existsSync(resolve(rootDir, relativePath));
}

function readJsonFile<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, "utf8")) as T;
}

function readNdjsonFile<T>(filePath: string): T[] {
  const source = readFileSync(filePath, "utf8");

  return source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as T);
}

function parseCliOptions(argv: string[]): CliOptions {
  const options: CliOptions = {};

  for (const argument of argv) {
    const [flag, rawValue] = argument.split("=", 2);
    if (rawValue === undefined) {
      throw new Error(`Argument "${argument}" harus memakai format --name=value.`);
    }

    switch (flag) {
      case "--run-id":
        options.runId = rawValue;
        break;
      case "--dir":
        options.dir = resolve(process.cwd(), rawValue);
        break;
      default:
        throw new Error(`Argument "${flag}" tidak dikenal.`);
    }
  }

  return options;
}

function resolveRunDirectory(options: CliOptions): string {
  if (options.dir) {
    return options.dir;
  }

  if (options.runId) {
    return resolve(process.cwd(), "artifacts/paper-eval", options.runId);
  }

  throw new Error('Argumen "--run-id=<id>" atau "--dir=<path>" wajib diberikan.');
}

function renderCsvRow(values: string[]): string {
  return values
    .map((value) => {
      if (value.includes(",") || value.includes("\"") || value.includes("\n")) {
        return `"${value.replaceAll("\"", "\"\"")}"`;
      }

      return value;
    })
    .join(",");
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function ratio(numerator: number, denominator: number): number {
  if (denominator === 0) {
    return 0;
  }

  return numerator / denominator;
}

function average(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }

  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function percentile(values: number[], ratioValue: number): number {
  if (values.length === 0) {
    return 0;
  }

  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * ratioValue) - 1),
  );

  return sorted[index] ?? 0;
}

function groupBy<T>(
  items: T[],
  getKey: (item: T) => string,
): Map<string, T[]> {
  const grouped = new Map<string, T[]>();

  for (const item of items) {
    const key = getKey(item);
    const bucket = grouped.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      grouped.set(key, [item]);
    }
  }

  return grouped;
}

function escapePipe(value: string): string {
  return value.replaceAll("|", "\\|");
}

if (import.meta.main) {
  await main();
}
