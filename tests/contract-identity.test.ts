import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { MemoryConnector, createUMapRuntime, generateClientArtifacts, normalizeSchema, parseSchema, schemaContractIdentity, writeGeneratedClient } from "../src/index.ts";

function fixture() {
  const result = normalizeSchema(parseSchema(readFileSync("examples/schema/social-app.umap", "utf8")));
  if (!result.ok) throw new Error("Invalid fixture");
  return result.schema;
}

test("contract identity ignores connection configuration and object insertion order", () => {
  const a = fixture(), b = structuredClone(a);
  b.models = Object.fromEntries(Object.entries(b.models).reverse());
  for (const source of Object.values(b.datasources)) source.config = {};
  expect(schemaContractIdentity(a)).toBe(schemaContractIdentity(b));
});

test("generated client rejects changed contracts and missing identities before I/O", async () => {
  const schema = fixture();
  const directory = mkdtempSync(join(tmpdir(), "umap-contract-"));
  try {
    writeGeneratedClient(directory, generateClientArtifacts(schema));
    const { GeneratedUMapClient } = await import(pathToFileURL(join(directory, "client.ts")).href);
    const runtime = createUMapRuntime({ schema, connectors: {} });
    expect(() => new GeneratedUMapClient(runtime)).not.toThrow();
    expect(() => new GeneratedUMapClient()).not.toThrow();
    expect(() => new GeneratedUMapClient({ ...runtime, contractIdentity: undefined })).toThrow("umap_contract_mismatch");
    expect(() => new GeneratedUMapClient({ ...runtime, contractIdentity: "umap-contract-v0:old" })).toThrow("umap_contract_mismatch");
    const variants = [
      (s: typeof schema) => { s.models.User!.fields.email!.arity = "optional"; },
      (s: typeof schema) => { s.models.User!.fields.id!.type = "BigInt"; },
      (s: typeof schema) => { s.models.User!.fields.sessions!.arity = "optional"; },
      (s: typeof schema) => { s.models.User!.fields.email!.mappedName = "other_email"; },
    ];
    for (const change of variants) {
      const changed = structuredClone(schema); change(changed);
      expect(() => new GeneratedUMapClient(createUMapRuntime({ schema: changed, connectors: {} }))).toThrow("umap_contract_mismatch");
    }
    const original = runtime.contractIdentity;
    schema.models.User!.fields.email!.arity = "optional";
    expect(runtime.contractIdentity).toBe(original);
    expect(runtime.contractIdentity).not.toBe(schemaContractIdentity(schema));
    expect(() => new GeneratedUMapClient(runtime)).not.toThrow();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});


test("runtime executes its captured schema after caller mutates and replaces options", async () => {
  const schema = fixture();
  const sourceName = schema.models.User!.source.datasourceName;
  const options = { schema, connectors: { [sourceName]: new MemoryConnector({ providerKind: "sql", rowsByModel: { User: [{ id: 1, email: "a@example.test" }] } }) } };
  const runtime = createUMapRuntime(options);
  schema.models = {};
  options.schema = fixture();
  options.schema.models = {};
  expect(await runtime.findMany("User", { select: { id: true, email: true } })).toEqual([{ id: 1, email: "a@example.test" }]);
});
