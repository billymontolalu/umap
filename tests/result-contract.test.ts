import { expect, test } from "bun:test";
import { executeQuery, MongoConnector, normalizeSchema, parseSchema } from "../src/index.ts";
import type { Connector, ConnectorRow, QuerySelection } from "../src/index.ts";

const parsed = normalizeSchema(parseSchema(`
  datasource db { provider = "mongodb" url = env("CONTRACT_DB_URL") }
  enum State { OPEN CLOSED }
  type Detail { title String count Int note String? }
  model Entry {
    id Int @id
    title String
    note String?
    state State
    tags String[]
    detail Detail?
    history Detail[]
    @@source(db, kind: "collection", name: "entries")
  }
`));
if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
const schema = parsed.schema;
const capabilities = { equalityFilters: true, inFilters: true, comparisonFilters: true, ordering: true, pagination: true };
async function read(row: ConnectorRow, select: QuerySelection, native = false) {
  const connector: Connector = native ? new MongoConnector({ schema, datasourceName: "db", databaseName: "test", client: {
    db: () => ({ collection: () => ({ find: () => ({ toArray: async () => [row] }) }) }),
  } }) : { providerKind: "mongodb", capabilities, executeRead: async () => [row] };
  return executeQuery(schema, { db: connector }, { modelName: "Entry", action: "findMany", args: { select } });
}

for (const native of [false, true]) {
  const prefix = native ? "Mongo boundary" : "custom connector boundary";
  for (const [label, row, select, code] of [
    ["required field missing", {}, { title: true }, "result_required_field_missing"],
    ["required field null", { title: null }, { title: true }, "result_required_field_missing"],
    ["invalid enum", { state: "OTHER" }, { state: true }, "result_enum_invalid"],
    ["non-list", { tags: "wrong" }, { tags: true }, "result_list_expected"],
    ["null list element", { tags: [null] }, { tags: true }, "result_list_item_null"],
    ["embedded primitive", { detail: 4 }, { detail: { title: true } }, "result_object_expected"],
    ["embedded required field missing", { detail: {} }, { detail: { title: true } }, "result_required_field_missing"],
    ["embedded list primitive", { history: [42] }, { history: { title: true } }, "result_object_expected"],
  ] as const) {
    test(`${prefix}: rejects ${label}`, async () => {
      await expect(read(row, select, native)).rejects.toMatchObject({ code });
    });
  }
  test(`${prefix}: normalizes optional/list absence and validates only requested leaves`, async () => {
    expect(await read({ detail: { title: "ok" } }, { note: true, tags: true, detail: { title: true }, history: { title: true } }, native))
      .toEqual([{ note: null, tags: [], detail: { title: "ok" }, history: [] }]);
  });
  test(`${prefix}: ignores invalid unselected embedded scalar`, async () => {
    expect(await read({ detail: { title: "ok", count: "invalid" } }, { detail: { title: true } }, native)).toEqual([{ detail: { title: "ok" } }]);
  });
  test(`${prefix}: validates each selected embedded list item`, async () => {
    expect(await read({ history: [{ title: "a" }, { title: "b", note: "present" }] }, { history: { title: true, note: true } }, native))
      .toEqual([{ history: [{ title: "a", note: null }, { title: "b", note: "present" }] }]);
  });
}


test("empty embedded selection rejects rather than promising a missing result field", async () => {
  await expect(read({ detail: {} }, { detail: {} })).rejects.toMatchObject({ code: "query_select_empty_embedded" });
});

test("sparse lists and invalid canonical scalars from custom connectors reject", async () => {
  await expect(read({ tags: Array(1) }, { tags: true })).rejects.toMatchObject({ code: "result_list_item_null" });
  await expect(read({ detail: { count: NaN } }, { detail: { count: true } })).rejects.toMatchObject({ code: "result_scalar_invalid", path: "Entry.detail.count" });
});
