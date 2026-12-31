import type { NormalizedDatasource, NormalizedFunctionCallValue, NormalizedSchemaGraph, NormalizedValue } from "../schema/normalize.ts";
import type { ConnectorRegistry } from "./connector.ts";
import { createUMapRuntime, type CreateUMapRuntimeOptions, type UMapRuntime } from "./executor.ts";
import { MongoConnector, type MongoConnectorOptions, type MongoClientLike } from "./mongodb-connector.ts";
import { Neo4jConnector, type Neo4jConnectorOptions, type Neo4jDriverLike } from "./neo4j-connector.ts";
import { SQLConnector, type SQLConnectorOptions, type SQLUnsafeClient } from "./sql-connector.ts";

export interface SQLConnectorOverride {
  client?: SQLUnsafeClient | undefined;
  connectionString?: string | URL | undefined;
  clientOptions?: Record<string, unknown> | undefined;
}

export interface MongoConnectorOverride {
  client?: MongoClientLike | undefined;
  connectionString?: string | URL | undefined;
  databaseName?: string | undefined;
  clientOptions?: Record<string, unknown> | undefined;
}

export interface Neo4jConnectorOverride {
  driver?: Neo4jDriverLike | undefined;
  connectionString?: string | URL | undefined;
  username?: string | undefined;
  password?: string | undefined;
  database?: string | undefined;
  driverConfig?: Record<string, unknown> | undefined;
}

export interface RuntimeBootstrapOptions {
  env?: Record<string, string | undefined> | undefined;
  sql?: Record<string, SQLConnectorOverride> | undefined;
  mongodb?: Record<string, MongoConnectorOverride> | undefined;
  neo4j?: Record<string, Neo4jConnectorOverride> | undefined;
}

export type RuntimeBootstrapErrorCode =
  | "runtime_bootstrap_missing_connection_string"
  | "runtime_bootstrap_missing_mongodb_database_name"
  | "runtime_bootstrap_missing_neo4j_username"
  | "runtime_bootstrap_missing_neo4j_password";

export class RuntimeBootstrapError extends Error {
  readonly code: RuntimeBootstrapErrorCode;

  constructor(code: RuntimeBootstrapErrorCode, message: string) {
    super(message);
    this.name = "RuntimeBootstrapError";
    this.code = code;
  }
}

export function createConnectorRegistryFromSchema(
  schema: NormalizedSchemaGraph,
  options: RuntimeBootstrapOptions = {},
): ConnectorRegistry {
  const registry: ConnectorRegistry = {};

  for (const datasource of Object.values(schema.datasources)) {
    if (datasource.providerKind === "sql") {
      registry[datasource.name] = createSQLConnector(schema, datasource, options);
      continue;
    }

    if (datasource.providerKind === "mongodb") {
      registry[datasource.name] = createMongoConnector(schema, datasource, options);
      continue;
    }

    if (datasource.providerKind === "neo4j") {
      registry[datasource.name] = createNeo4jConnector(schema, datasource, options);
    }
  }

  return registry;
}

export function createRuntimeFromSchema(
  schema: NormalizedSchemaGraph,
  options: RuntimeBootstrapOptions = {},
): UMapRuntime {
  return createUMapRuntime({
    schema,
    connectors: createConnectorRegistryFromSchema(schema, options),
  } satisfies CreateUMapRuntimeOptions);
}

export function resolveSQLDatasourceConnectionString(
  datasource: NormalizedDatasource,
  env: Record<string, string | undefined> | undefined = process.env,
): string | undefined {
  return resolveDatasourceConnectionString(datasource, env);
}

export function resolveMongoDatasourceConnectionString(
  datasource: NormalizedDatasource,
  env: Record<string, string | undefined> | undefined = process.env,
): string | undefined {
  return resolveDatasourceConnectionString(datasource, env);
}

export function resolveMongoDatasourceDatabaseName(
  datasource: NormalizedDatasource,
  env: Record<string, string | undefined> | undefined = process.env,
): string | undefined {
  return resolveDatasourceConfigString(datasource, "database", env);
}

export function resolveNeo4jDatasourceConnectionString(
  datasource: NormalizedDatasource,
  env: Record<string, string | undefined> | undefined = process.env,
): string | undefined {
  return resolveDatasourceConnectionString(datasource, env);
}

export function resolveNeo4jDatasourceUsername(
  datasource: NormalizedDatasource,
  env: Record<string, string | undefined> | undefined = process.env,
): string | undefined {
  return resolveDatasourceConfigString(datasource, "username", env);
}

export function resolveNeo4jDatasourcePassword(
  datasource: NormalizedDatasource,
  env: Record<string, string | undefined> | undefined = process.env,
): string | undefined {
  return resolveDatasourceConfigString(datasource, "password", env);
}

export function resolveNeo4jDatasourceDatabase(
  datasource: NormalizedDatasource,
  env: Record<string, string | undefined> | undefined = process.env,
): string | undefined {
  return resolveDatasourceConfigString(datasource, "database", env);
}

function resolveDatasourceConnectionString(
  datasource: NormalizedDatasource,
  env: Record<string, string | undefined> | undefined = process.env,
): string | undefined {
  const urlValue = datasource.config.url;
  if (!urlValue) {
    return undefined;
  }

  return resolveNormalizedStringValue(urlValue, env);
}

function resolveDatasourceConfigString(
  datasource: NormalizedDatasource,
  key: string,
  env: Record<string, string | undefined> | undefined = process.env,
): string | undefined {
  const value = datasource.config[key];
  if (!value) {
    return undefined;
  }

  return resolveNormalizedStringValue(value, env);
}

export function resolveNormalizedStringValue(
  value: NormalizedValue,
  env: Record<string, string | undefined> | undefined = process.env,
): string | undefined {
  if (typeof value === "string") {
    return value;
  }

  if (isEnvFunctionCall(value)) {
    const envVarName = value.args[0]?.kind === "argument" && typeof value.args[0].value === "string"
      ? value.args[0].value
      : undefined;

    if (!envVarName) {
      return undefined;
    }

    return env[envVarName];
  }

  return undefined;
}

function isEnvFunctionCall(value: NormalizedValue): value is NormalizedFunctionCallValue {
  return typeof value === "object" && value !== null && "kind" in value && value.kind === "function_call" && value.callee === "env";
}

function createSQLConnector(
  schema: NormalizedSchemaGraph,
  datasource: NormalizedDatasource,
  options: RuntimeBootstrapOptions,
) {
  const override = options.sql?.[datasource.name];
  const connectionString =
    override?.connectionString ?? resolveSQLDatasourceConnectionString(datasource, options.env);

  if (!connectionString && !override?.client) {
    throw new RuntimeBootstrapError(
      "runtime_bootstrap_missing_connection_string",
      buildMissingConnectionStringMessage(datasource, "SQL connector"),
    );
  }

  return new SQLConnector({
    schema,
    datasourceName: datasource.name,
    client: override?.client,
    connectionString,
    clientOptions: override?.clientOptions,
  } satisfies SQLConnectorOptions);
}

function createMongoConnector(
  schema: NormalizedSchemaGraph,
  datasource: NormalizedDatasource,
  options: RuntimeBootstrapOptions,
) {
  const override = options.mongodb?.[datasource.name];
  const connectionString =
    override?.connectionString ?? resolveMongoDatasourceConnectionString(datasource, options.env);
  const databaseName =
    override?.databaseName ?? resolveMongoDatasourceDatabaseName(datasource, options.env);

  if (!databaseName) {
    throw new RuntimeBootstrapError(
      "runtime_bootstrap_missing_mongodb_database_name",
      buildMissingConfigMessage(datasource, "database", "database name", "MongoDB connector"),
    );
  }

  if (!connectionString && !override?.client) {
    throw new RuntimeBootstrapError(
      "runtime_bootstrap_missing_connection_string",
      buildMissingConnectionStringMessage(datasource, "MongoDB connector"),
    );
  }

  return new MongoConnector({
    schema,
    datasourceName: datasource.name,
    databaseName,
    client: override?.client,
    connectionString,
    clientOptions: override?.clientOptions,
  } satisfies MongoConnectorOptions);
}

function createNeo4jConnector(
  schema: NormalizedSchemaGraph,
  datasource: NormalizedDatasource,
  options: RuntimeBootstrapOptions,
) {
  const override = options.neo4j?.[datasource.name];
  const connectionString =
    override?.connectionString ?? resolveNeo4jDatasourceConnectionString(datasource, options.env);
  const username =
    override?.username ?? resolveNeo4jDatasourceUsername(datasource, options.env);
  const password =
    override?.password ?? resolveNeo4jDatasourcePassword(datasource, options.env);
  const database =
    override?.database ?? resolveNeo4jDatasourceDatabase(datasource, options.env);

  if (!connectionString && !override?.driver) {
    throw new RuntimeBootstrapError(
      "runtime_bootstrap_missing_connection_string",
      buildMissingConnectionStringMessage(datasource, "Neo4j connector"),
    );
  }

  if (!override?.driver && !username) {
    throw new RuntimeBootstrapError(
      "runtime_bootstrap_missing_neo4j_username",
      buildMissingConfigMessage(datasource, "username", "username", "Neo4j connector"),
    );
  }

  if (!override?.driver && !password) {
    throw new RuntimeBootstrapError(
      "runtime_bootstrap_missing_neo4j_password",
      buildMissingConfigMessage(datasource, "password", "password", "Neo4j connector"),
    );
  }

  return new Neo4jConnector({
    schema,
    datasourceName: datasource.name,
    driver: override?.driver,
    connectionString,
    username,
    password,
    database,
    driverConfig: override?.driverConfig,
  } satisfies Neo4jConnectorOptions);
}

function buildMissingConnectionStringMessage(
  datasource: NormalizedDatasource,
  connectorLabel: string,
): string {
  const urlValue = datasource.config.url;
  const envVarName = urlValue ? getEnvVarNameFromNormalizedValue(urlValue) : undefined;

  if (envVarName) {
    return `Missing connection string for datasource "${datasource.name}". Set environment variable "${envVarName}" or provide a ${connectorLabel} override.`;
  }

  return `Missing connection string for datasource "${datasource.name}". Provide a valid datasource url or a ${connectorLabel} override.`;
}

function buildMissingConfigMessage(
  datasource: NormalizedDatasource,
  key: string,
  label: string,
  connectorLabel: string,
): string {
  const value = datasource.config[key];
  const envVarName = value ? getEnvVarNameFromNormalizedValue(value) : undefined;

  if (envVarName) {
    return `Missing ${label} for datasource "${datasource.name}". Set environment variable "${envVarName}" or provide a ${connectorLabel} override.`;
  }

  return `Missing ${label} for datasource "${datasource.name}". Provide a valid datasource ${key} config or a ${connectorLabel} override.`;
}

function getEnvVarNameFromNormalizedValue(value: NormalizedValue): string | undefined {
  if (!isEnvFunctionCall(value)) {
    return undefined;
  }

  const firstArg = value.args[0];
  if (!firstArg || firstArg.kind !== "argument" || typeof firstArg.value !== "string") {
    return undefined;
  }

  return firstArg.value;
}
