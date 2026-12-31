import { expect, test } from "bun:test";
import { executeQuery, normalizeSchema, parseSchema } from "../src/index.ts";
import type { Connector, ConnectorRow } from "../src/index.ts";

function schemaFor(keyType = "Int", required = false) {
  const result = normalizeSchema(parseSchema(`
    datasource sql { provider = "mysql" url = env("TEST_SQL_URL") }
    datasource mongo { provider = "mongodb" url = env("TEST_MONGO_URL") }
    model Parent {
      id Int @id
      key ${keyType}? @unique
      children Child[] @relation("ParentChildren")
      @@source(sql, kind: "table", name: "parents")
    }
    model Child {
      id Int @id
      parentKey ${keyType}${required ? "" : "?"}
      parent Parent${required ? "" : "?"} @relation("ParentChildren", fields: [parentKey], references: [key])
      @@source(mongo, kind: "collection", name: "children")
      @@index([parentKey])
    }
  `));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.schema;
}

function connector(providerKind: Connector["providerKind"], rows: ConnectorRow[]): Connector {
  return {
    providerKind,
    capabilities: { equalityFilters: true, inFilters: true, comparisonFilters: true, ordering: true, pagination: true },
    // Deliberately return extra rows: the stitcher must still compare join keys.
    executeRead: async () => rows,
  };
}

function query(parents: ConnectorRow[], children: ConnectorRow[], keyType = "Int", filter = false) {
  return executeQuery(schemaFor(keyType), {
    sql: connector("sql", parents), mongo: connector("mongodb", children),
  }, {
    modelName: "Parent", action: "findMany",
    args: {
      ...(filter ? { where: { children: { id: { gt: 0 } } } } : {}),
      select: { id: true, children: { select: { id: true } } },
    },
  });
}

test("nullable keys do not match each other during stitching", async () => {
  expect(await query([{ id: 1, key: null }, { id: 2, key: 7 }], [
    { id: 10, parentKey: null }, { id: 11, parentKey: 7 },
  ])).toEqual([{ id: 1, children: [] }, { id: 2, children: [{ id: 11 }] }]);
});

test("nullable keys do not satisfy a relation filter", async () => {
  expect(await query([{ id: 1, key: null }, { id: 2, key: 7 }], [
    { id: 10, parentKey: null }, { id: 11, parentKey: 7 },
  ], "Int", true)).toEqual([{ id: 2, children: [{ id: 11 }] }]);
});

test("join preserves exact BigInt identity above the safe number range", async () => {
  expect(await query([{ id: 1, key: 9007199254740992n }, { id: 2, key: 9007199254740993n }], [
    { id: 11, parentKey: 9007199254740993n },
  ], "BigInt")).toEqual([{ id: 1, children: [] }, { id: 2, children: [{ id: 11 }] }]);
});

test("String keys use exact case-sensitive equality and hide internal keys", async () => {
  expect(await query([{ id: 1, key: "A" }, { id: 2, key: "a" }], [
    { id: 11, parentKey: "a" },
  ], "String")).toEqual([{ id: 1, children: [] }, { id: 2, children: [{ id: 11 }] }]);
});

for (const [name, value] of [["NaN", NaN], ["unsafe integer", 9007199254740992], ["object", {}], ["Date", new Date(0)]] as const) {
  test(`rejects unsupported parent key: ${name}`, async () => {
    await expect(query([{ id: 1, key: value }], [])).rejects.toMatchObject({ code: "runtime_join_key_unsupported" });
  });
}

test("rejects unsupported child keys rather than silently losing a match", async () => {
  await expect(query([{ id: 1, key: 7 }], [{ id: 11, parentKey: {} }])).rejects.toMatchObject({ code: "runtime_join_key_unsupported" });
});

test("reports a missing internal join field", async () => {
  await expect(query([{ id: 1 }], [])).rejects.toMatchObject({ code: "runtime_join_field_missing" });
});

test("unsupported declared key types reject before any connector read, even for empty data", async () => {
  let calls = 0;
  const sql = connector("sql", []);
  const mongo = connector("mongodb", []);
  sql.executeRead = mongo.executeRead = async () => { calls++; return []; };
  await expect(executeQuery(schemaFor("DateTime"), { sql, mongo }, {
    modelName: "Parent", action: "findMany", args: { select: { children: { select: { id: true } } } },
  })).rejects.toMatchObject({ code: "runtime_join_key_unsupported" });
  expect(calls).toBe(0);
});

test("a primitive join key must also match its declared type", async () => {
  await expect(query([{ id: 1, key: "7" }], [], "Int")).rejects.toMatchObject({ code: "runtime_join_key_type_mismatch" });
  await expect(query([{ id: 1, key: 7 }], [], "BigInt")).rejects.toMatchObject({ code: "runtime_join_key_type_mismatch" });
});


for (const [label, parents, required, code] of [
  ["required missing", [], true, "runtime_required_relation_missing"],
  ["singular duplicate", [{ id: 1, key: 7 }, { id: 2, key: 7 }], false, "runtime_singular_relation_multiple_rows"],
] as const) {
  test(`cardinality: ${label} rejects`, async () => {
    await expect(executeQuery(schemaFor("Int", required), {
      sql: connector("sql", [...parents]), mongo: connector("mongodb", [{ id: 10, parentKey: 7 }]),
    }, { modelName: "Child", action: "findMany", args: { select: { id: true, parent: { select: { id: true } } } } }))
      .rejects.toMatchObject({ code });
  });
}

test("cardinality: optional missing singular becomes null", async () => {
  expect(await executeQuery(schemaFor(), {
    sql: connector("sql", []), mongo: connector("mongodb", [{ id: 10, parentKey: 7 }]),
  }, { modelName: "Child", action: "findMany", args: { select: { id: true, parent: { select: { id: true } } } } }))
    .toEqual([{ id: 10, parent: null }]);
});
