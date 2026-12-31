import { SQL } from "bun";
import { MongoClient, Long } from "mongodb";
import neo4j from "neo4j-driver";
import { deepStrictEqual } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, existsSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { createConnectorRegistryFromSchema, executeQuery, normalizeSchema, parseSchema } from "../../src/index.ts";
import type { QueryArgs } from "../../src/index.ts";
import { isDockerAvailable, startDockerContainer, waitForCondition } from "../../tests/real-db-testkit.ts";
import type { DockerTestContainer } from "../../tests/real-db-testkit.ts";
import { fixture, relationOracle, schemaText, sources, modelNames } from "../../experiments/live-contract/fixture.ts";
import type { KeyKind, Row, Source } from "../../experiments/live-contract/fixture.ts";

const output = resolve(process.argv[2] ?? `artifacts/paper-eval/2026-10-01-live-contract-${Date.now()}`);
if (existsSync(output)) throw new Error("Output directory already exists; choose a new run directory.");
mkdirSync(output, { recursive: true });
const json = (value: unknown) => JSON.stringify(value, (_, v) => typeof v === "bigint" ? { $bigint: v.toString() } : v, 2);
writeFileSync(resolve(output, "runner-source.ts"), readFileSync(import.meta.path));
writeFileSync(resolve(output, "fixture-source.ts"), readFileSync("experiments/live-contract/fixture.ts"));
const runtimeHashes = Object.fromEntries(readdirSync("src", { recursive: true }).filter((path): path is string => typeof path === "string" && path.endsWith(".ts")).sort().map(path => [path,
  createHash("sha256").update(readFileSync(resolve("src", path))).digest("hex")]));
const images = { mysql: "mysql:8.4", mongodb: "mongo:7.0", neo4j: "neo4j:5.26-community" };
const containers: DockerTestContainer[] = [];
const cases: Array<Record<string, unknown>> = [];
const report: Record<string, unknown> = {
  suite: "live-contract-v1", evidence: "live-server-correctness", startedAt: new Date().toISOString(),
  status: "running", images, bun: Bun.version, arch: process.arch, platform: process.platform,
  fixtureHash: createHash("sha256").update(readFileSync("experiments/live-contract/fixture.ts")).digest("hex"),
  runnerHash: createHash("sha256").update(readFileSync(import.meta.path)).digest("hex"),
  runtimeHashes, cases,
};
let sql: SQL | undefined;
let mongo: MongoClient | undefined;
let graph: ReturnType<typeof neo4j.driver> | undefined;

async function main() {
  if (!isDockerAvailable()) throw new Error("Docker daemon unavailable; no live result was produced.");
  const mysqlContainer = startDockerContainer({ namePrefix: "umap-live-mysql", image: images.mysql, ports: ["3306"], env: {
    MYSQL_ROOT_PASSWORD: "isolated-fixture-only", MYSQL_DATABASE: "fixture", MYSQL_USER: "fixture", MYSQL_PASSWORD: "isolated-fixture-only",
  } });
  containers.push(mysqlContainer);
  const mongoContainer = startDockerContainer({ namePrefix: "umap-live-mongo", image: images.mongodb, ports: ["27017"] });
  containers.push(mongoContainer);
  const neoContainer = startDockerContainer({ namePrefix: "umap-live-neo4j", image: images.neo4j, ports: ["7687"], env: {
    NEO4J_AUTH: "neo4j/isolated-fixture-only", NEO4J_server_memory_heap_initial__size: "256m", NEO4J_server_memory_heap_max__size: "512m", NEO4J_server_memory_pagecache_size: "128m",
  } });
  containers.push(neoContainer);
  report.containers = containers.map(c => ({ name: c.name, imageId: spawnSync("docker", ["inspect", "--format", "{{.Image}}", c.name], { encoding: "utf8" }).stdout.trim() }));
  report.imageDigests = Object.fromEntries(Object.entries(images).map(([key, value]) => [key,
    spawnSync("docker", ["image", "inspect", "--format", "{{json .RepoDigests}}", value], { encoding: "utf8" }).stdout.trim()]));
  // Only this newly created loopback fixture: encrypted auth with its self-signed certificate.
  // This runner accepts no external database URL.
  const makeSQL = () => new SQL(`mysql://fixture:isolated-fixture-only@127.0.0.1:${mysqlContainer.ports["3306"]}/fixture`, {
    max: 1, connectionTimeout: 2, tls: { rejectUnauthorized: false },
  });
  mongo = new MongoClient(`mongodb://127.0.0.1:${mongoContainer.ports["27017"]}`, { serverSelectionTimeoutMS: 1000, promoteLongs: false });
  graph = neo4j.driver(`bolt://127.0.0.1:${neoContainer.ports["7687"]}`, neo4j.auth.basic("neo4j", "isolated-fixture-only"), { connectionTimeout: 2000 });
  const ready = await Promise.allSettled([
    waitForCondition("MySQL", async () => {
      const probe = makeSQL();
      try { await probe.unsafe("SELECT 1"); } finally { await probe.close(); }
    }, { timeoutMs: 120000 }),
    waitForCondition("MongoDB", async () => { await mongo!.connect(); await mongo!.db("admin").command({ ping: 1 }); }, { timeoutMs: 120000 }),
    waitForCondition("Neo4j", async () => { await graph!.verifyConnectivity(); }, { timeoutMs: 120000 }),
  ]);
  for (const result of ready) if (result.status === "rejected") throw result.reason;
  sql = makeSQL();
  console.log("READY MySQL, MongoDB, Neo4j");
  report.versions = {
    mysql: (await sql.unsafe("SELECT VERSION() AS version"))[0].version,
    mongodb: (await mongo.db("admin").command({ buildInfo: 1 })).version,
    neo4j: (await cypher("CALL dbms.components() YIELD versions RETURN versions[0] AS version"))[0]!.version,
  };
  for (const kind of ["String", "Int", "BigInt"] as const) await runKind(kind);
  report.status = cases.every(c => c.pass) ? "passed" : "failed";
  if (report.status !== "passed") process.exitCode = 1;
}
async function cypher(query: string, params: Record<string, unknown> = {}): Promise<Record<string, any>[]> {
  const session = graph!.session({ database: "neo4j" });
  try { return (await session.run(query, params)).records.map(record => record.toObject()); }
  finally { await session.close(); }
}
async function seed(kind: KeyKind, rows: Record<Source, Row[]>) {
  await sql!.unsafe("DROP TABLE IF EXISTS entries");
  const type = kind === "String" ? "VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin" : "BIGINT";
  await sql!.unsafe(`CREATE TABLE entries (id INT PRIMARY KEY, \`key\` ${type} NOT NULL UNIQUE, link ${type} NULL, INDEX(link))`);
  // Seed numeric values via decimal strings independently of UMap parameter encoding.
  for (const row of rows.mysql) await sql!.unsafe("INSERT INTO entries (id, `key`, link) VALUES (?, ?, ?)", [row.id, String(row.key), row.link === null ? null : String(row.link)]);
  const db = mongo!.db("fixture");
  await db.collection("entries").drop().catch((e: { code?: number }) => { if (e.code !== 26) throw e; });
  await db.createCollection("entries", { collation: { locale: "simple" } });
  const toMongo = (v: Row["link"]) => typeof v === "bigint" ? Long.fromString(v.toString()) : v;
  await db.collection("entries").insertMany(rows.mongodb.map(r => ({ id: r.id, key: toMongo(r.key), link: toMongo(r.link) })));
  await db.collection("entries").createIndex({ key: 1 }, { unique: true });
  await db.collection("entries").createIndex({ link: 1 });
  await cypher("MATCH (n:entries) DETACH DELETE n");
  const toNeo = (v: Row["link"]) => typeof v === "bigint" || typeof v === "number" ? neo4j.int(String(v)) : v;
  for (const r of rows.neo4j) await cypher("CREATE (:entries {id: $id, key: $key, link: $link})", { id: neo4j.int(r.id), key: toNeo(r.key), link: toNeo(r.link) });
  await cypher("CREATE CONSTRAINT fixture_key IF NOT EXISTS FOR (n:entries) REQUIRE n.key IS UNIQUE");
  await cypher("CREATE INDEX fixture_link IF NOT EXISTS FOR (n:entries) ON (n.link)");
  await cypher("CALL db.awaitIndexes(60)");
}
async function nativeRows(kind: KeyKind): Promise<Record<Source, Row[]>> {
  // Independent handwritten full scans; no generated native query or UMap normalizer.
  const raw = {
    mysql: await sql!.unsafe("SELECT id, `key`, link FROM entries ORDER BY id"),
    mongodb: await mongo!.db("fixture").collection("entries").find({}, { projection: { _id: 0, id: 1, key: 1, link: 1 } }).sort({ id: 1 }).toArray(),
    neo4j: await cypher("MATCH (n:entries) RETURN n.id AS id, n.key AS key, n.link AS link ORDER BY n.id"),
  };
  function text(v: unknown): string { return String(v); }
  function key(v: unknown): Row["link"] {
    if (v === null || v === undefined) return null;
    return kind === "String" ? text(v) : kind === "BigInt" ? BigInt(text(v)) : Number(text(v));
  }
  return Object.fromEntries(sources.map(source => [source, raw[source].map((r: any) => ({ id: Number(text(r.id)), key: key(r.key), link: key(r.link) }))])) as Record<Source, Row[]>;
}
async function check(id: string, expected: unknown, action: () => Promise<unknown>) {
  try {
    const actual = await action();
    try { deepStrictEqual(actual, expected); cases.push({ id, pass: true, expected, actual }); }
    catch { cases.push({ id, pass: false, expected, actual }); }
  } catch (error) { cases.push({ id, pass: false, expected, error: error instanceof Error ? error.message : String(error) }); }
  console.log(`${cases.at(-1)!.pass ? "PASS" : "FAIL"} ${id}`);
}
async function runKind(kind: KeyKind) {
  const rows = Object.fromEntries(sources.map(source => [source, fixture(kind, source)])) as Record<Source, Row[]>;
  await seed(kind, rows);
  const native = await nativeRows(kind);
  for (const source of sources) await check(`${kind}/native-seed/${source}`, rows[source], async () => native[source]);
  const text = schemaText(kind);
  writeFileSync(resolve(output, `${kind}.umap`), text);
  const parsed = normalizeSchema(parseSchema(text));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  const schema = parsed.schema;
  const connectors = createConnectorRegistryFromSchema(schema, {
    sql: { mysql: { client: sql! } }, mongodb: { mongodb: { client: mongo!, databaseName: "fixture" } },
    neo4j: { neo4j: { driver: graph!, database: "neo4j" } },
  });
  const query = (source: Source, args: QueryArgs) => executeQuery(schema, connectors, { modelName: modelNames[source], action: "findMany", args });
  for (const source of sources) for (const target of sources) {
    if (source === target) continue;
    const field = `to_${target}`;
    await check(`${kind}/${source}->${target}`, relationOracle(native[source], native[target], field), () => query(source, {
      orderBy: { id: "asc" }, select: { id: true, key: true, [field]: { select: { id: true, key: true } } },
    }));
  }
  for (const source of sources) {
    const root = native[source][0]!;
    await check(`${kind}/${source}/unique-key`, { id: root.id, key: root.key }, () => executeQuery(schema, connectors, {
      modelName: modelNames[source], action: "findUnique", args: { where: { key: root.key }, select: { id: true, key: true } },
    }));
    for (const target of sources) {
      if (source === target) continue;
      const field = `from_${target}`;
      const expected = native[source].map(parent => ({ id: parent.id,
        [field]: native[target].filter(child => child.link !== null && child.link === parent.key)
          .sort((a, b) => a.id - b.id).map(child => ({ id: child.id })),
      }));
      await check(`${kind}/${source}<-${target}/many`, expected, () => query(source, {
        orderBy: { id: "asc" }, select: { id: true, [field]: { orderBy: { id: "asc" }, select: { id: true } } },
      }));
    }
  }
  const firstTarget = native.mongodb.find(r => r.key === native.mysql[0]!.link)!;
  const nextTarget = native.neo4j.find(r => r.key === firstTarget.link)!;
  await check(`${kind}/three-source-chain`, [{ id: 1, to_mongodb: { id: firstTarget.id, to_neo4j: { id: nextTarget.id } } }], () => query("mysql", {
    where: { id: 1 }, select: { id: true, to_mongodb: { select: { id: true, to_neo4j: { select: { id: true } } } } },
  }));
  await check(`${kind}/neo4j/explicit-skip-limit`, [{ id: native.neo4j[1]!.id }], () => query("neo4j", {
    orderBy: { id: "asc" }, skip: 1, take: 1, select: { id: true },
  }));
  const matched = native.mysql.filter(r => native.mongodb.some(c => c.key === r.link && c.id === native.mongodb[0]!.id)).map(r => ({ id: r.id }));
  await check(`${kind}/relation-filter-before-page`, matched.slice(0, 1), () => query("mysql", {
    where: { to_mongodb: { id: native.mongodb[0]!.id } }, orderBy: { id: "asc" }, take: 1, select: { id: true },
  }));
}
try { await main(); }
catch (error) { report.status = "failed"; report.setupError = error instanceof Error ? error.message : String(error); process.exitCode = 1; }
finally {
  await Promise.allSettled([sql?.close(), mongo?.close(), graph?.close()]);
  for (const container of [...containers].reverse()) container.stop();
  report.finishedAt = new Date().toISOString();
  report.passed = cases.filter(c => c.pass).length;
  report.failed = cases.filter(c => !c.pass).length;
  report.cleanup = "requested removal of all containers created by this run";
  writeFileSync(resolve(output, "report.json"), json(report));
  console.log(json({ status: report.status, passed: report.passed, failed: report.failed, report: resolve(output, "report.json"), error: report.setupError }));
}
