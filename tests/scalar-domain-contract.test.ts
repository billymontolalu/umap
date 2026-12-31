import { describe, expect, test } from "bun:test";
import { Binary, Double, Int32, Long } from "mongodb";
import neo4j from "neo4j-driver";

import { MongoConnector, Neo4jConnector, SQLConnector, normalizeSchema, parseSchema } from "../src/index.ts";
import type { Connector, ConnectorRow } from "../src/index.ts";

type Provider = "mysql" | "mongodb" | "neo4j";

// Actual connector read boundaries with deterministic driver doubles. No live DBMS.
async function readValue(provider: Provider, scalar: string, value: unknown): Promise<unknown> {
  const kind = { mysql: "table", mongodb: "collection", neo4j: "node" }[provider];
  const parsed = normalizeSchema(parseSchema(`
    datasource source { provider = "${provider}" url = env("CONTRACT_TEST_URL") }
    model Sample {
      id Int @id
      value ${scalar}
      @@source(source, kind: "${kind}", name: "sample")
    }
  `));
  if (!parsed.ok) throw new Error("Invalid test schema");
  const schema = parsed.schema;
  const rows: ConnectorRow[] = [{ id: 1, value }];
  let connector: Connector;
  if (provider === "mysql") {
    connector = new SQLConnector({ schema, datasourceName: "source", client: {
      async unsafe<T = unknown>(): Promise<T> { return rows as T; },
    } });
  } else if (provider === "mongodb") {
    connector = new MongoConnector({ schema, datasourceName: "source", databaseName: "test", client: {
      db: () => ({ collection: () => ({ find: () => ({ toArray: async () => rows }) }) }),
    } });
  } else {
    connector = new Neo4jConnector({ schema, datasourceName: "source", driver: {
      session: () => ({ run: async () => ({ records: rows.map(row => ({ toObject: () => row })) }), close: async () => {} }),
    } });
  }
  const result = await connector.executeRead({
    kind: "root", stepId: "scalar-contract", modelName: "Sample",
    source: schema.models.Sample.source, action: "findMany", projection: ["value"],
  }, { stepId: "scalar-contract", path: ["Sample"] });
  return result[0]?.value;
}

const invalidCases: Array<[string, string, unknown, string]> = [
  ["String", "object coercion", {}, "string"],
  ["String", "number coercion", 42, "string"],
  ["Int", "fraction", 1.5, "int"],
  ["Int", "unsafe integer", 9007199254740992, "int"],
  ["Int", "exact text outside safe range", "9007199254740993", "int"],
  ["Int", "empty string", "", "int"],
  ["Int", "boolean", true, "int"],
  ["Int", "NaN", NaN, "int"],
  ["Float", "infinity", Infinity, "float"],
  ["Float", "not a number", "invalid", "float"],
  ["Float", "whitespace", " ", "float"],
  ["Float", "hex notation", "0xff", "float"],
  ["Boolean", "arbitrary string", "not-a-boolean", "boolean"],
  ["Boolean", "nonbinary number", 2, "boolean"],
  ["BigInt", "already rounded number", 9007199254740992, "bigint"],
  ["BigInt", "fraction", 1.5, "bigint"],
  ["DateTime", "invalid object", new Date(NaN), "datetime"],
  ["DateTime", "invalid text", "not-a-date", "datetime"],
  ["Bytes", "unrecognized input", {}, "bytes"],
  ["Bytes", "out of range", [256], "bytes"],
  ["Bytes", "fractional byte", [1.5], "bytes"],
];
const validCases: Array<[string, string, unknown, unknown]> = [
  ["Int", "upper safe bound", "9007199254740991", 9007199254740991],
  ["Int", "lower safe bound", -9007199254740991n, -9007199254740991],
  ["Float", "exponent", "1.25e2", 125],
  ["Boolean", "false text", "false", false],
  ["Boolean", "zero", 0, false],
  ["Boolean", "one", 1, true],
  ["BigInt", "exact beyond safe number", "9007199254740993", 9007199254740993n],
  ["DateTime", "UTC instant", "2026-09-30T00:00:00.000Z", new Date("2026-09-30T00:00:00.000Z")],
  ["Bytes", "byte bounds", [0, 255], new Uint8Array([0, 255])],
  ["Bytes", "empty bytes", [], new Uint8Array()],
];

for (const provider of ["mysql", "mongodb", "neo4j"] as const) {
  describe(`${provider} scalar domain contract`, () => {
    for (const [scalar, label, input, code] of invalidCases) {
      test(`rejects ${scalar}: ${label}`, async () => {
        await expect(readValue(provider, scalar, input)).rejects.toMatchObject({
          name: "ScalarNormalizationError", code: `scalar_${code}_invalid_value`,
        });
      });
    }
    for (const [scalar, label, input, expected] of validCases) {
      test(`accepts ${scalar}: ${label}`, async () => {
        expect(await readValue(provider, scalar, input)).toEqual(expected);
      });
    }
  });
}

test("MongoDB native wrappers preserve exact integers and bytes", async () => {
  expect(await readValue("mongodb", "Int", new Int32(42))).toBe(42);
  expect(await readValue("mongodb", "Float", new Double(1.25))).toBe(1.25);
  expect(await readValue("mongodb", "BigInt", Long.fromString("9007199254740993"))).toBe(9007199254740993n);
  await expect(readValue("mongodb", "Int", Long.fromString("9007199254740993"))).rejects.toMatchObject({ code: "scalar_int_invalid_value" });
  expect(await readValue("mongodb", "Bytes", new Binary(new Uint8Array([0, 255])))).toEqual(new Uint8Array([0, 255]));
});

test("Neo4j native integers and signed byte arrays preserve values", async () => {
  expect(await readValue("neo4j", "Int", neo4j.int("42"))).toBe(42);
  expect(await readValue("neo4j", "BigInt", neo4j.int("9007199254740993"))).toBe(9007199254740993n);
  await expect(readValue("neo4j", "Int", neo4j.int("9007199254740993"))).rejects.toMatchObject({ code: "scalar_int_invalid_value" });
  expect(await readValue("neo4j", "Bytes", new Int8Array([0, -1]))).toEqual(new Uint8Array([0, 255]));
});

for (const provider of ["mysql", "mongodb", "neo4j"] as const) {
  test(`${provider}: missing/null optional scalar becomes null`, async () => {
    expect(await readValue(provider, "String?", undefined)).toBeNull();
    expect(await readValue(provider, "String?", null)).toBeNull();
  });
  if (provider !== "mysql") test(`${provider}: missing/null lists become empty arrays`, async () => {
    expect(await readValue(provider, "String[]", undefined)).toEqual([]);
    expect(await readValue(provider, "String[]", null)).toEqual([]);
  });
  test(`${provider}: rejects required null${provider === "mysql" ? "" : ", non-list and null list items before scalar coercion"}`, async () => {
    await expect(readValue(provider, "String", null)).rejects.toMatchObject({ code: "result_required_field_missing" });
    if (provider !== "mysql") {
      await expect(readValue(provider, "String[]", "wrong")).rejects.toMatchObject({ code: "result_list_expected" });
      await expect(readValue(provider, "String[]", [null])).rejects.toMatchObject({ code: "result_list_item_null" });
    }
  });
}
