import { SQL } from "bun";
import { MongoClient } from "mongodb";
import neo4j from "neo4j-driver";
import { spawnSync } from "node:child_process";
import { isDockerAvailable, startDockerContainer, waitForCondition } from "../../tests/real-db-testkit.ts";
import type { DockerTestContainer } from "../../tests/real-db-testkit.ts";
export async function startEnvironment() {
 const containers: DockerTestContainer[] = [];
 let sql: SQL | undefined, mongo: MongoClient | undefined, graph: ReturnType<typeof neo4j.driver> | undefined;
 const images = { mysql: "mysql@sha256:c831a0f11348d402b43d77453e17d770be2eef356615a2823fe0f5a0d6c8b9af", mongodb: "mongo@sha256:9854f7139445d766a9523571d6f047530c45547460ffcf8259eb2bf4264632ca", neo4j: "neo4j@sha256:5eb12ad77fa46ab73e23df9ea1f43f5c0f2a79523435577648e046be042b9b93" };
 const report: Record<string, unknown> = { images, bun: Bun.version, architecture: process.arch };
 async function close() {
  await Promise.allSettled([sql?.close(), mongo?.close(), graph?.close()]);
  for (const c of [...containers].reverse()) c.stop();
 }
 async function cypher(query: string, params: Record<string, unknown> = {}) {
  const session = graph!.session({ database: "neo4j" });
  try { return (await session.run(query, params)).records.map(r => r.toObject()); }
  finally { await session.close(); }
 }
 if (!isDockerAvailable()) throw new Error("Docker daemon unavailable");
 try {
  const mysqlContainer = startDockerContainer({ namePrefix: "umap-compare-mysql", image: images.mysql, ports: ["3306"], env: {
    MYSQL_ROOT_PASSWORD: "isolated-fixture-only", MYSQL_DATABASE: "fixture", MYSQL_USER: "fixture", MYSQL_PASSWORD: "isolated-fixture-only",
  } });
  containers.push(mysqlContainer);
  const mongoContainer = startDockerContainer({ namePrefix: "umap-compare-mongo", image: images.mongodb, ports: ["27017"] });
  containers.push(mongoContainer);
  const neoContainer = startDockerContainer({ namePrefix: "umap-compare-neo4j", image: images.neo4j, ports: ["7687"], env: {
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
  return { sql, mongo, graph, cypher, close, report };
 } catch (error) { await close(); throw error; }
}
