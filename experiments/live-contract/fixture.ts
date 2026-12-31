// Logical fixture/oracle: no dependency on UMap planner, normalizer, or stitcher.
export const sources = ["mysql", "mongodb", "neo4j"] as const;
export type Source = typeof sources[number];
export type KeyKind = "String" | "Int" | "BigInt";
export type Key = string | number | bigint;
export interface Row { id: number; key: Key; link: Key | null }
export const modelNames = { mysql: "SqlEntry", mongodb: "DocEntry", neo4j: "GraphEntry" };

export function fixture(kind: KeyKind, source: Source = "mysql"): Row[] {
  const keys: Key[] = kind === "String" ? ["A", "a", "A ", "absent", "orphan"] :
    kind === "Int" ? [9007199254740991, 9007199254740990, -9007199254740991, 41, 42] :
    [9007199254740993n, 9007199254740992n, -9007199254740993n, 41n, 42n];
  const base = sources.indexOf(source) * 100;
  return [
    { id: base + 1, key: keys[0]!, link: keys[1]! },
    { id: base + 2, key: keys[1]!, link: keys[0]! },
    { id: base + 3, key: keys[2]!, link: null },
    { id: base + 4, key: keys[4]!, link: keys[3]! },
  ];
}

export function relationOracle(parents: Row[], children: Row[], field: string) {
  return parents.map(parent => ({ id: parent.id, key: parent.key,
    [field]: parent.link === null ? null : (() => {
      const matches = children.filter(child => child.key === parent.link);
      if (matches.length > 1) throw new Error("Oracle fixture violates unique key");
      const match = matches[0];
      return match ? { id: match.id, key: match.key } : null;
    })(),
  }));
}

export function schemaText(kind: KeyKind): string {
  const stores = { mysql: "table", mongodb: "collection", neo4j: "node" };
  return sources.map(source => `datasource ${source} { provider = "${source}" url = env("UNUSED_${source}") }`).join("\n") + "\n" +
    sources.map(source => `model ${modelNames[source]} {
      id Int @id
      key ${kind} @unique
      link ${kind}?
      ${sources.filter(other => other !== source).map(other => `
        to_${other} ${modelNames[other]}? @relation("${source}_${other}", fields: [link], references: [key])
        from_${other} ${modelNames[other]}[] @relation("${other}_${source}")`).join("\n")}
      @@index([link])
      @@source(${source}, kind: "${stores[source]}", name: "entries")
    }`).join("\n");
}
