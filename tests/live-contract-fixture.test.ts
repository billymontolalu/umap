import { expect, test } from "bun:test";
import { fixture, relationOracle, schemaText } from "../experiments/live-contract/fixture.ts";
import { normalizeSchema, parseSchema } from "../src/index.ts";

for (const kind of ["String", "Int", "BigInt"] as const) {
  test(`live fixture ${kind}: valid schema and independent identity oracle`, () => {
    expect(normalizeSchema(parseSchema(schemaText(kind))).ok).toBe(true);
    const rows = fixture(kind, "mysql");
    const target = fixture(kind, "mongodb");
    const result = relationOracle(rows, target, "child");
    expect(result).toEqual([
      { id: 1, key: rows[0]!.key, child: { id: 102, key: target[1]!.key } },
      { id: 2, key: rows[1]!.key, child: { id: 101, key: target[0]!.key } },
      { id: 3, key: rows[2]!.key, child: null },
      { id: 4, key: rows[3]!.key, child: null },
    ]);
  });
}
test("oracle distinguishes exact BigInt keys and rejects duplicate targets", () => {
  const parent = fixture("BigInt");
  const children = fixture("BigInt", "neo4j");
  expect(parent[0]!.key).not.toBe(parent[1]!.key);
  expect(() => relationOracle(parent, [...children, children[0]!], "child")).toThrow("unique key");
});
