import type {
  ConnectorAggregatePlan,
  ConnectorAggregateResult,
  Connector,
  ConnectorCapabilities,
  ConnectorReadPlan,
  ConnectorRow,
  ConnectorWritePlan,
  ConnectorWriteResult,
  QueryExecutionContext,
} from "./connector.ts";

export interface MemoryConnectorOptions {
  providerKind: Connector["providerKind"];
  rowsByModel: Record<string, ConnectorRow[]>;
}

const MEMORY_CAPABILITIES: ConnectorCapabilities = {
  equalityFilters: true,
  inFilters: true,
  comparisonFilters: true,
  ordering: true,
  pagination: true,
  distinct: true,
  singleSourceAggregates: true,
  createOne: true,
  updateOne: true,
  deleteOne: true,
  rootSelectionAfterWrite: true,
  embeddedWrites: true,
  listReplacementWrites: true,
};

export class MemoryConnector implements Connector {
  readonly providerKind: Connector["providerKind"];
  readonly capabilities = MEMORY_CAPABILITIES;

  constructor(private readonly options: MemoryConnectorOptions) {
    this.providerKind = options.providerKind;
  }

  async executeRead(
    plan: ConnectorReadPlan,
    _ctx: QueryExecutionContext,
  ): Promise<ConnectorRow[]> {
    const sourceRows = this.options.rowsByModel[plan.modelName] ?? [];
    let rows = sourceRows.filter((row) => matchesJoinConstraint(row, plan));
    rows = rows.filter((row) => matchesWhere(row, plan.where));
    rows = sortRows(rows, plan.orderBy);
    rows = applyDistinct(rows, plan);

    if (plan.skip !== undefined) {
      rows = rows.slice(plan.skip);
    }

    if (plan.take !== undefined) {
      rows = rows.slice(0, plan.take);
    }

    return rows.map((row) => projectRow(row, plan.projection));
  }

  async executeWrite(
    plan: ConnectorWritePlan,
    _ctx: QueryExecutionContext,
  ): Promise<ConnectorWriteResult> {
    const rows = this.options.rowsByModel[plan.modelName] ?? [];

    if (plan.action === "create") {
      const createdRow = cloneRow(plan.data ?? {});
      rows.push(createdRow);
      this.options.rowsByModel[plan.modelName] = rows;

      return {
        row: projectRow(createdRow, plan.projection),
        notFound: false,
      };
    }

    const matchIndex = rows.findIndex((row) => matchesWhere(row, plan.where));
    if (matchIndex === -1) {
      return {
        row: null,
        notFound: true,
      };
    }

    const matchedRow = rows[matchIndex]!;

    if (plan.action === "update") {
      const updatedRow = mergeRows(matchedRow, plan.data ?? {});
      rows[matchIndex] = updatedRow;
      this.options.rowsByModel[plan.modelName] = rows;

      return {
        row: projectRow(updatedRow, plan.projection),
        notFound: false,
      };
    }

    rows.splice(matchIndex, 1);
    this.options.rowsByModel[plan.modelName] = rows;

    return {
      row: projectRow(matchedRow, plan.projection),
      notFound: false,
    };
  }

  async executeAggregate(
    plan: ConnectorAggregatePlan,
    _ctx: QueryExecutionContext,
  ): Promise<ConnectorAggregateResult> {
    const sourceRows = this.options.rowsByModel[plan.modelName] ?? [];
    const rows = sourceRows.filter((row) => matchesWhere(row, plan.where));

    return aggregateRows(rows, plan.selection);
  }
}

function matchesJoinConstraint(
  row: ConnectorRow,
  plan: ConnectorReadPlan,
): boolean {
  if (plan.kind !== "relation") {
    return true;
  }

  const value = getValueAtPath(row, plan.join.field);
  return plan.join.values.some((expected) => Object.is(value, expected));
}

function matchesWhere(
  row: ConnectorRow,
  where: Record<string, unknown> | undefined,
): boolean {
  return matchesWhereObject(row, where);
}

function matchesWhereObject(
  row: ConnectorRow | undefined,
  where: Record<string, unknown> | undefined,
): boolean {
  if (!where) {
    return true;
  }

  if (!row || typeof row !== "object" || Array.isArray(row)) {
    return false;
  }

  return Object.entries(where).every(([fieldName, expectedValue]) =>
    matchesWhereValue(getValueAtPath(row, fieldName), expectedValue),
  );
}

function matchesWhereValue(actual: unknown, expected: unknown): boolean {
  if (isEmbeddedListSomeFilter(expected)) {
    return (
      Array.isArray(actual) &&
      actual.some((entry) =>
        matchesWhereObject(
          typeof entry === "object" && entry !== null && !Array.isArray(entry)
            ? (entry as ConnectorRow)
            : undefined,
          expected.some,
        ),
      )
    );
  }

  if (!isPlainObject(expected)) {
    return Object.is(actual, expected);
  }

  if (Array.isArray(expected.in)) {
    return expected.in.some((item) => Object.is(actual, item));
  }

  if (expected.gt !== undefined && !(compare(actual, expected.gt) > 0)) {
    return false;
  }

  if (expected.gte !== undefined && !(compare(actual, expected.gte) >= 0)) {
    return false;
  }

  if (expected.lt !== undefined && !(compare(actual, expected.lt) < 0)) {
    return false;
  }

  if (expected.lte !== undefined && !(compare(actual, expected.lte) <= 0)) {
    return false;
  }

  return true;
}

function sortRows(
  rows: ConnectorRow[],
  orderBy: unknown,
): ConnectorRow[] {
  const instructions = normalizeOrderBy(orderBy);
  if (instructions.length === 0) {
    return [...rows];
  }

  return [...rows].sort((left, right) => {
    for (const instruction of instructions) {
      const comparison = compare(
        getValueAtPath(left, instruction.field),
        getValueAtPath(right, instruction.field),
      );
      if (comparison !== 0) {
        return instruction.direction === "asc" ? comparison : -comparison;
      }
    }

    return 0;
  });
}

function normalizeOrderBy(
  orderBy: unknown,
): Array<{ field: string; direction: "asc" | "desc" }> {
  if (Array.isArray(orderBy)) {
    return orderBy.flatMap((entry) => normalizeOrderBy(entry));
  }

  if (!isPlainObject(orderBy)) {
    return [];
  }

  return Object.entries(orderBy)
    .filter(
      (entry): entry is [string, "asc" | "desc"] =>
        entry[1] === "asc" || entry[1] === "desc",
    )
    .map(([field, direction]) => ({
      field,
      direction,
    }));
}

function projectRow(row: ConnectorRow, projection: string[]): ConnectorRow {
  if (projection.length === 0) {
    return {};
  }

  const projected: ConnectorRow = {};

  for (const fieldName of projection) {
    projected[fieldName] = getValueAtPath(row, fieldName);
  }

  return projected;
}

function applyDistinct(
  rows: ConnectorRow[],
  plan: ConnectorReadPlan,
): ConnectorRow[] {
  if (plan.kind !== "root" || !plan.distinct || plan.distinct.length === 0) {
    return rows;
  }

  const seen = new Set<string>();
  const deduped: ConnectorRow[] = [];

  for (const row of rows) {
    const key = canonicalizeDistinctTuple(
      plan.distinct.map((fieldName) => getValueAtPath(row, fieldName)),
    );

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(row);
  }

  return deduped;
}

function aggregateRows(
  rows: ConnectorRow[],
  selection: ConnectorAggregatePlan["selection"],
): ConnectorAggregateResult {
  const result: ConnectorAggregateResult = {};

  if (selection._count) {
    const counts: Record<string, number> = {};

    if (selection._count._all) {
      counts._all = rows.length;
    }

    for (const fieldName of selection._count.fields) {
      counts[fieldName] = rows.reduce(
        (count, row) => isNonNullAggregateValue(getValueAtPath(row, fieldName)) ? count + 1 : count,
        0,
      );
    }

    result._count = counts;
  }

  if (selection._min) {
    result._min = Object.fromEntries(
      selection._min.map((fieldName) => [
        fieldName,
        reduceMinOrMax(rows, fieldName, "min"),
      ]),
    );
  }

  if (selection._max) {
    result._max = Object.fromEntries(
      selection._max.map((fieldName) => [
        fieldName,
        reduceMinOrMax(rows, fieldName, "max"),
      ]),
    );
  }

  if (selection._sum) {
    result._sum = Object.fromEntries(
      selection._sum.map((fieldName) => [
        fieldName,
        sumAggregateValues(
          rows.flatMap((row) => {
            const value = getValueAtPath(row, fieldName);
            return value === null || value === undefined ? [] : [value];
          }),
        ),
      ]),
    );
  }

  if (selection._avg) {
    result._avg = Object.fromEntries(
      selection._avg.map((fieldName) => [
        fieldName,
        averageAggregateValues(
          rows.flatMap((row) => {
            const value = getValueAtPath(row, fieldName);
            return value === null || value === undefined ? [] : [value];
          }),
        ),
      ]),
    );
  }

  return result;
}

function isNonNullAggregateValue(value: unknown): boolean {
  return value !== null && value !== undefined;
}

function reduceMinOrMax(
  rows: ConnectorRow[],
  fieldName: string,
  mode: "min" | "max",
): unknown {
  let bestValue: unknown = null;
  let hasValue = false;

  for (const row of rows) {
    const value = getValueAtPath(row, fieldName);

    if (!isNonNullAggregateValue(value)) {
      continue;
    }

    if (!hasValue) {
      bestValue = value;
      hasValue = true;
      continue;
    }

    const comparison = compare(value, bestValue);
    if ((mode === "min" && comparison < 0) || (mode === "max" && comparison > 0)) {
      bestValue = value;
    }
  }

  return hasValue ? bestValue : null;
}

function sumAggregateValues(values: unknown[]): number | bigint | string | null {
  if (values.length === 0) {
    return null;
  }

  const firstValue = values[0];

  if (typeof firstValue === "bigint") {
    return values.reduce<bigint>(
      (sum, value) => sum + BigInt(value as bigint),
      0n,
    );
  }

  if (typeof firstValue === "string") {
    const sum = values.reduce<number>((total, value) => total + Number(value), 0);
    return String(sum);
  }

  return values.reduce<number>((sum, value) => sum + Number(value), 0);
}

function averageAggregateValues(values: unknown[]): number | null {
  if (values.length === 0) {
    return null;
  }

  const sum = values.reduce<number>((total, value) => total + Number(value), 0);
  return sum / values.length;
}

function mergeRows(
  current: ConnectorRow,
  updates: Record<string, unknown>,
): ConnectorRow {
  const merged: ConnectorRow = cloneRow(current);

  for (const [fieldName, value] of Object.entries(updates)) {
    merged[fieldName] = cloneValue(value);
  }

  return merged;
}

function cloneRow(row: Record<string, unknown>): ConnectorRow {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, cloneValue(value)]),
  );
}

function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => cloneValue(entry));
  }

  if (value instanceof Date) {
    return new Date(value.getTime());
  }

  if (value instanceof Uint8Array) {
    return new Uint8Array(value);
  }

  if (typeof value !== "object" || value === null) {
    return value;
  }

  return cloneRow(value as Record<string, unknown>);
}

function getValueAtPath(row: ConnectorRow, fieldPath: string): unknown {
  const segments = fieldPath.split(".");
  let current: unknown = row;

  for (const segment of segments) {
    if (typeof current !== "object" || current === null || Array.isArray(current)) {
      return undefined;
    }

    current = (current as ConnectorRow)[segment];
  }

  return current;
}

function canonicalizeDistinctTuple(values: unknown[]): string {
  return JSON.stringify(values.map((value) => toCanonicalDistinctValue(value)));
}

function toCanonicalDistinctValue(value: unknown): unknown {
  if (value === undefined) {
    return {
      $type: "Undefined",
    };
  }

  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value;
  }

  if (typeof value === "number") {
    return Number.isFinite(value)
      ? value
      : {
        $type: "NonFiniteNumber",
        value: String(value),
      };
  }

  if (typeof value === "bigint") {
    return {
      $type: "BigInt",
      value: value.toString(),
    };
  }

  if (value instanceof Date) {
    return {
      $type: "Date",
      value: value.toISOString(),
    };
  }

  if (Array.isArray(value)) {
    return value.map((entry) => toCanonicalDistinctValue(entry));
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, toCanonicalDistinctValue(value[key])]),
    );
  }

  return {
    $type: "Stringified",
    value: String(value),
  };
}

function compare(left: unknown, right: unknown): number {
  if (left === right) {
    return 0;
  }

  if (left instanceof Date && right instanceof Date) {
    return left.getTime() - right.getTime();
  }

  if (typeof left === "number" && typeof right === "number") {
    return left - right;
  }

  if (typeof left === "bigint" && typeof right === "bigint") {
    return left > right ? 1 : -1;
  }

  const leftValue = String(left);
  const rightValue = String(right);

  return leftValue.localeCompare(rightValue);
}

function isPlainObject(
  value: unknown,
): value is Record<string, unknown> & {
  in?: unknown;
  gt?: unknown;
  gte?: unknown;
  lt?: unknown;
  lte?: unknown;
} {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEmbeddedListSomeFilter(
  value: unknown,
): value is { some: Record<string, unknown> } {
  return isPlainObject(value) && "some" in value && isPlainObject(value.some);
}
