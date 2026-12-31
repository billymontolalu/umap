import type { QueryAction } from "../planner/query-plan.ts";
import type { WriteAction } from "../planner/write-plan.ts";
import type {
  NormalizedProviderKind,
  NormalizedSource,
} from "../schema/normalize.ts";

export interface ConnectorCapabilities {
  equalityFilters: boolean;
  inFilters: boolean;
  comparisonFilters: boolean;
  ordering: boolean;
  pagination: boolean;
  distinct?: boolean;
  singleSourceAggregates?: boolean;
  createOne?: boolean;
  updateOne?: boolean;
  deleteOne?: boolean;
  rootSelectionAfterWrite?: boolean;
  embeddedWrites?: boolean;
  listReplacementWrites?: boolean;
}

export interface ConnectorJoinConstraint {
  field: string;
  operator: "in";
  values: unknown[];
}

export interface RootConnectorReadPlan {
  kind: "root";
  stepId: string;
  modelName: string;
  source: NormalizedSource;
  action: QueryAction;
  projection: string[];
  /** Logical leaf paths needed for selected output and local operations. */
  contractProjection?: string[];
  where?: Record<string, unknown> | undefined;
  orderBy?: unknown | undefined;
  distinct?: string[] | undefined;
  take?: number | undefined;
  skip?: number | undefined;
}

export interface RelationConnectorReadPlan {
  kind: "relation";
  stepId: string;
  modelName: string;
  source: NormalizedSource;
  relationFieldName: string;
  parentModelName: string;
  projection: string[];
  /** Logical leaf paths needed for selected output and local operations. */
  contractProjection?: string[];
  where?: Record<string, unknown> | undefined;
  orderBy?: unknown | undefined;
  take?: number | undefined;
  skip?: number | undefined;
  join: ConnectorJoinConstraint;
}

export type ConnectorReadPlan =
  | RootConnectorReadPlan
  | RelationConnectorReadPlan;

export interface ConnectorAggregateSelection {
  _count?: {
    _all?: boolean;
    fields: string[];
  };
  _min?: string[];
  _max?: string[];
  _sum?: string[];
  _avg?: string[];
}

export interface RootConnectorAggregatePlan {
  kind: "root";
  stepId: string;
  modelName: string;
  source: NormalizedSource;
  where?: Record<string, unknown> | undefined;
  selection: ConnectorAggregateSelection;
}

export type ConnectorAggregatePlan = RootConnectorAggregatePlan;

export interface RootConnectorWritePlan {
  kind: "root";
  stepId: string;
  modelName: string;
  source: NormalizedSource;
  action: WriteAction;
  projection: string[];
  where?: Record<string, unknown> | undefined;
  readbackWhere?: Record<string, unknown> | undefined;
  data?: Record<string, unknown> | undefined;
}

export type ConnectorWritePlan = RootConnectorWritePlan;

export interface QueryExecutionContext {
  stepId: string;
  path: string[];
}

export type ConnectorRow = Record<string, unknown>;

export interface ConnectorWriteResult {
  row: ConnectorRow | null;
  notFound: boolean;
}

export interface ConnectorAggregateResult {
  _count?: Record<string, number>;
  _min?: Record<string, unknown>;
  _max?: Record<string, unknown>;
  _sum?: Record<string, unknown>;
  _avg?: Record<string, unknown>;
}

export interface Connector {
  readonly providerKind: Exclude<NormalizedProviderKind, "unknown">;
  readonly capabilities: ConnectorCapabilities;
  executeRead(
    plan: ConnectorReadPlan,
    ctx: QueryExecutionContext,
  ): Promise<ConnectorRow[]>;
  executeWrite?(
    plan: ConnectorWritePlan,
    ctx: QueryExecutionContext,
  ): Promise<ConnectorWriteResult>;
  executeAggregate?(
    plan: ConnectorAggregatePlan,
    ctx: QueryExecutionContext,
  ): Promise<ConnectorAggregateResult>;
}

export type ConnectorRegistry = Record<string, Connector>;
