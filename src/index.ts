export { CONTRACT_PROTOCOL, schemaContractIdentity } from "./schema/contract-identity.ts";
export {
  formatQueryExecutionTrace,
  formatQueryPlanExplain,
  formatWritePlanExplain,
} from "./query-inspect.ts";
export {
  buildReferenceResultShape,
  ReferenceShapeError,
  renderReferenceShapeTypeScript,
  validateValueAgainstReferenceShape,
} from "./experiments/reference-shape.ts";
export {
  renderReferenceTypeWitnessSource,
} from "./experiments/type-witness.ts";
export {
  createUMapIssue,
  formatSchemaDiagnostics,
  formatThrownUMapError,
  renderUMapIssue,
  renderUMapIssues,
} from "./error-format.ts";
export {
  LexerError,
  ParserError,
  parseSchema,
} from "./schema/parser.ts";
export {
  generateClientArtifacts,
  resolveGeneratorConfig,
  resolveGeneratorOutputPath,
  writeGeneratedClient,
} from "./generator/client.ts";
export {
  validateSchema,
} from "./schema/validate.ts";
export {
  normalizeSchema,
  SchemaNormalizationError,
} from "./schema/normalize.ts";
export {
  buildQueryPlan,
  QueryPlannerError,
} from "./planner/query-plan.ts";
export {
  buildWritePlan,
  WritePlannerError,
} from "./planner/write-plan.ts";
export {
  createQueryExecutionTrace,
  createUMapRuntime,
  executeSingleSourceAggregate,
  executeSingleSourceCount,
  executeMutation,
  executePlannedQuery,
  executePlannedMutation,
  executeQuery,
  executeQueryWithTrace,
  RuntimeExecutionError,
} from "./runtime/executor.ts";
export {
  MemoryConnector,
} from "./runtime/memory-connector.ts";
export {
  buildMongoAggregateQuery,
  buildMongoReadQuery,
  MongoConnector,
  MongoConnectorError,
} from "./runtime/mongodb-connector.ts";
export {
  buildNeo4jAggregateQuery,
  buildNeo4jReadQuery,
  Neo4jConnector,
  Neo4jConnectorError,
} from "./runtime/neo4j-connector.ts";
export {
  createConnectorRegistryFromSchema,
  createRuntimeFromSchema,
  resolveMongoDatasourceConnectionString,
  resolveMongoDatasourceDatabaseName,
  resolveNeo4jDatasourceConnectionString,
  resolveNeo4jDatasourceDatabase,
  resolveNeo4jDatasourcePassword,
  resolveNeo4jDatasourceUsername,
  resolveNormalizedStringValue,
  resolveSQLDatasourceConnectionString,
  RuntimeBootstrapError,
} from "./runtime/bootstrap.ts";
export {
  normalizeCanonicalDecimal,
  ScalarNormalizationError,
} from "./runtime/scalar-normalization.ts";
export {
  buildSQLAggregateQuery,
  buildSQLReadQuery,
  SQLConnector,
  SQLConnectorError,
} from "./runtime/sql-connector.ts";

export type {
  ReferenceTypeWitnessInput,
} from "./experiments/type-witness.ts";
export type {
  ReferenceArrayShape,
  ReferenceConformanceIssue,
  ReferenceConformanceResult,
  ReferenceObjectShape,
  ReferenceScalarShape,
  ReferenceShape,
} from "./experiments/reference-shape.ts";
export type {
  UMapIssue,
  UMapIssueLocation,
  UMapIssueSeverity,
} from "./error-format.ts";
export type {
  ArgumentNode,
  ArrayExpressionNode,
  AssignmentNode,
  AttributeNode,
  BlockNode,
  BooleanExpressionNode,
  DatasourceBlockNode,
  EnumBlockNode,
  EnumMemberNode,
  ExpressionNode,
  FieldNode,
  FieldTypeNode,
  FunctionCallExpressionNode,
  GeneratorBlockNode,
  IdentifierExpressionNode,
  ModelAttributeNode,
  ModelBlockNode,
  ModelItemNode,
  NamedArgumentNode,
  NumberExpressionNode,
  PositionalArgumentNode,
  SchemaAst,
  Span,
  StringExpressionNode,
  TypeBlockNode,
} from "./schema/ast.ts";
export type {
  SchemaDiagnostic,
  SchemaDiagnosticSeverity,
  SchemaValidationResult,
} from "./schema/validate.ts";
export type {
  NormalizedArgument,
  NormalizedArrayValue,
  NormalizedDatasource,
  NormalizedEnum,
  NormalizedField,
  NormalizedFunctionCallValue,
  NormalizedIdentifierValue,
  NormalizedIndex,
  NormalizedModel,
  NormalizedNamedArgument,
  NormalizedPositionalArgument,
  NormalizedProviderKind,
  NormalizedRelation,
  NormalizedSchemaGraph,
  NormalizedSource,
  NormalizedType,
  NormalizedValue,
  SchemaNormalizationErrorCode,
  SchemaNormalizationResult,
} from "./schema/normalize.ts";
export type {
  GenerateClientArtifactsResult,
  GeneratedFile,
  GeneratorConfig,
} from "./generator/client.ts";
export type {
  BuildQueryPlanInput,
  MaterializeStep,
  QueryAction,
  QueryArgs,
  QueryCapabilityRequirements,
  QueryOrderInstruction,
  QueryPagePlan,
  QueryJoinStrategy,
  QueryPlan,
  QueryPlanJoin,
  QueryPlanNode,
  QueryPlanRelationNode,
  QueryPlanStep,
  QueryPlannerErrorCode,
  QueryResultCardinality,
  QuerySelection,
  QuerySelectionMode,
  QuerySelectionValue,
  RelationFetchStep,
  RootFetchStep,
  StitchRelationStep,
} from "./planner/query-plan.ts";
export type {
  BuildWritePlanInput,
  MutationArgs,
  RootWriteStep,
  WriteAction,
  WriteCapabilityRequirements,
  WritePlan,
  WritePlanStep,
  WritePlannerErrorCode,
  WriteSelectionMode,
} from "./planner/write-plan.ts";
export type {
  ConnectorAggregatePlan,
  ConnectorAggregateResult,
  ConnectorAggregateSelection,
  Connector,
  ConnectorCapabilities,
  ConnectorJoinConstraint,
  ConnectorReadPlan,
  ConnectorRegistry,
  ConnectorRow,
  ConnectorWritePlan,
  ConnectorWriteResult,
  QueryExecutionContext,
  RelationConnectorReadPlan,
  RootConnectorReadPlan,
  RootConnectorWritePlan,
} from "./runtime/connector.ts";
export type {
  ExecutePlannedQueryOptions,
  CreateUMapRuntimeOptions,
  QueryExecutionTrace,
  QueryExecutionTraceEvent,
  QueryFetchTraceEvent,
  QueryMaterializeTraceEvent,
  QueryPaginationTraceEvent,
  QueryRelationFilterTraceEvent,
  QueryRootOrderingTraceEvent,
  QueryRelationStitchTraceEvent,
  RuntimeExecutionErrorCode,
  SingleSourceAggregateArgs,
  SingleSourceCountArgs,
  UMapPageResult,
  UMapRuntime,
} from "./runtime/executor.ts";
export type {
  ScalarNormalizationErrorCode,
} from "./runtime/scalar-normalization.ts";
export type {
  MemoryConnectorOptions,
} from "./runtime/memory-connector.ts";
export type {
  MongoClientLike,
  MongoAggregateCursor,
  MongoCollectionClient,
  MongoConnectorErrorCode,
  MongoConnectorOptions,
  MongoDatabaseClient,
  MongoFindCursor,
  MongoFindOptions,
  RenderedMongoReadQuery,
  RenderedMongoAggregateQuery,
} from "./runtime/mongodb-connector.ts";
export type {
  Neo4jConnectorErrorCode,
  Neo4jConnectorOptions,
  Neo4jDriverLike,
  Neo4jQueryResultLike,
  Neo4jRecordLike,
  Neo4jSessionLike,
  RenderedNeo4jReadQuery,
} from "./runtime/neo4j-connector.ts";
export type {
  MongoConnectorOverride,
  Neo4jConnectorOverride,
  RuntimeBootstrapErrorCode,
  RuntimeBootstrapOptions,
  SQLConnectorOverride,
} from "./runtime/bootstrap.ts";
export type {
  RenderedSQLQuery,
  SQLConnectorErrorCode,
  SQLConnectorOptions,
  SQLUnsafeClient,
} from "./runtime/sql-connector.ts";

export { ResultContractError } from "./runtime/result-contract.ts";
export type { ResultContractErrorCode } from "./runtime/result-contract.ts";
export { JoinKeyEncodingError } from "./runtime/join-key-contract.ts";
