import { expect, test } from "bun:test";
import { BSON, Long, ObjectId } from "mongodb";
import neo4j from "neo4j-driver";
import { executeQuery, MongoConnector, Neo4jConnector, SQLConnector, normalizeSchema, parseSchema } from "../src/index.ts";
import type { Connector, ConnectorRow } from "../src/index.ts";

type Provider = "mysql" | "mongodb" | "neo4j";
function schemaFor(parent: Provider, child: Provider, type: string) {
  const kinds = { mysql: "table", mongodb: "collection", neo4j: "node" };
  const result = normalizeSchema(parseSchema(`
    datasource source { provider = "${parent}" url = env("SOURCE_URL") }
    datasource target { provider = "${child}" url = env("TARGET_URL") }
    model Parent {
      id ${type} @id
      children Child[] @relation("Children")
      @@source(source, kind: "${kinds[parent]}", name: "parents")
    }
    model Child {
      id Int @id
      parentId ${type} @map("parent_key")
      parent Parent @relation("Children", fields: [parentId], references: [id])
      @@source(target, kind: "${kinds[child]}", name: "children")
      @@index([parentId])
    }
  `));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.schema;
}
function native(provider: Provider, value: string | number | bigint): unknown {
  if (typeof value === "bigint") return provider === "mysql" ? value.toString() : provider === "mongodb" ? Long.fromBigInt(value) : neo4j.int(value.toString());
  if (typeof value === "number" && provider === "neo4j") return neo4j.int(value);
  return value;
}
async function run(parent: Provider, child: Provider, type: string, key: string | number | bigint, sourceOverride?: unknown) {
  const schema = schemaFor(parent, child, type);
  let sent: unknown;
  let targetReads = 0;
  function make(provider: Provider, datasourceName: string, rows: ConnectorRow[]): Connector {
    function capture(query: unknown) { if (datasourceName === "target") { sent = query; targetReads++; } }
    if (provider === "mysql") return new SQLConnector({ schema, datasourceName, client: {
      async unsafe<T = unknown>(_query: string, values?: unknown[]): Promise<T> { capture(values); return rows as T; },
    } });
    if (provider === "mongodb") return new MongoConnector({ schema, datasourceName, databaseName: "test", client: {
      db: () => ({ collection: () => ({ find: (filter: Record<string, unknown>) => { capture(filter); return { toArray: async () => rows }; } }) }),
    } });
    return new Neo4jConnector({ schema, datasourceName, driver: {
      session: () => ({ run: async (_query: string, parameters?: Record<string, unknown>) => {
        capture(parameters); return { records: rows.map(row => ({ toObject: () => row })) };
      }, close: async () => {} }),
    } });
  }
  const targetKey = child === "mongodb" ? "parent_key" : "parentId";
  // For the overflow rejection case, avoid constructing an already wrapped native key.
  const targetRows = typeof key === "bigint" && key > (1n << 63n) - 1n ? [] : [
    { id: native(child, 11), [targetKey]: native(child, key) },
    { id: native(child, 12), [targetKey]: native(child, typeof key === "string" ? key + " " : typeof key === "bigint" ? key - 1n : key - 1) },
  ];
  const result = executeQuery(schema, {
    source: make(parent, "source", [{ id: sourceOverride ?? native(parent, key) }]),
    target: make(child, "target", targetRows),
  }, { modelName: "Parent", action: "findMany", args: { select: { id: true, children: { select: { id: true } } } } });
  return { result, getSent: () => sent, getTargetReads: () => targetReads };
}

for (const parent of ["mysql", "mongodb", "neo4j"] as const) {
  for (const child of ["mysql", "mongodb", "neo4j"] as const) {
    if (parent === child) continue;
    for (const [type, key] of [["String", "Account-A"], ["Int", 9007199254740991], ["BigInt", 9007199254740993n]] as const) {
      test(`${parent} -> ${child}: exact ${type} parameter and relation identity`, async () => {
        const probe = await run(parent, child, type, key);
        expect(await probe.result).toEqual([{ id: key, children: [{ id: 11 }] }]);
        const sent = probe.getSent();
        let parameter: unknown;
        if (child === "mysql") parameter = (sent as unknown[])[0];
        else if (child === "neo4j") {
          parameter = (Object.values(sent as Record<string, unknown>)[0] as unknown[])[0];
          if (neo4j.isInt(parameter)) parameter = parameter.toBigInt();
        } else {
          // Exercise BSON serialization, not just JS object equality.
          const wire = BSON.deserialize(BSON.serialize(sent as Record<string, unknown>), { promoteLongs: false });
          parameter = wire.parent_key.$in[0];
          if (Long.isLong(parameter)) parameter = parameter.toBigInt();
        }
        expect(parameter).toBe(key);
        expect(probe.getTargetReads()).toBe(1);
      });
    }
  }
}

for (const child of ["mongodb", "neo4j"] as const) {
  test(`rejects out-of-range BigInt before ${child} I/O`, async () => {
    const probe = await run("mysql", child, "BigInt", 1n << 63n);
    await expect(probe.result).rejects.toMatchObject({ code: "join_key_encoding_invalid" });
    expect(probe.getTargetReads()).toBe(0);
  });
}

test("rejects implicit ObjectId-to-String conversion for a declared relation key", async () => {
  const probe = await run("mongodb", "mysql", "String", "507f1f77bcf86cd799439011", new ObjectId("507f1f77bcf86cd799439011"));
  await expect(probe.result).rejects.toMatchObject({ code: "scalar_string_invalid_value" });
  expect(probe.getTargetReads()).toBe(0);
});
