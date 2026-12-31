// Shared experiment specification, not imported by production runtime.
export const variants = ["before", "scalar-required", "relation-required", "key-bigint", "cardinality-many"] as const;
export type Variant = typeof variants[number];
export function schemaFor(v: Variant): string {
 const key=v==="key-bigint"?"BigInt":"Int";
 return `datasource sql { provider = "mysql" url = env("UNUSED_SQL") }
datasource mongo { provider = "mongodb" url = env("UNUSED_MONGO") }
datasource graph { provider = "neo4j" url = env("UNUSED_GRAPH") }
model User {
 id ${key} @id
 nickname String${v==="scalar-required"?"":"?"}
 entries Entry[] @relation("Entries")
 profile Profile${v==="cardinality-many"?"[]":v==="relation-required"?"":"?"} @relation("Profiles")
 @@source(sql, kind: "table", name: "change_users")
}
model Entry {
 id String @id @map("_id")
 userId ${key}
 value String
 user User @relation("Entries", fields: [userId], references: [id])
 @@source(mongo, kind: "collection", name: "change_entries")
}
model Profile {
 id String @id
 userId ${key}
 bio String
 user User @relation("Profiles", fields: [userId], references: [id])
 @@source(graph, kind: "node", name: "ChangeProfile")
}`;
}
export const selection = {id:true,nickname:true,entries:{orderBy:{id:"asc"},select:{id:true,value:true}},profile:{orderBy:{id:"asc"},select:{id:true,bio:true}}} as const;
export const args={orderBy:{id:"asc"},select:selection} as const;
export interface Fixture {
 users: Array<{id: number|bigint; nickname: string|null}>;
 entries: Array<{id:string;userId:number|bigint;value:string}>;
 profiles: Array<{id:string;userId:number|bigint;bio:string}>;
}
export function fixture(kind:"base"|"repaired"|"duplicate"|"bigint"):Fixture {
 const ids=kind==="bigint"?[9007199254740992n,9007199254740993n]:[1,2];
 return {users:ids.map((id,i)=>({id,nickname:kind==="repaired"||i===0?`name${i}`:null})),
 entries:ids.map((userId,i)=>({id:`e${i}`,userId,value:`value${i}`})),
 profiles:kind==="repaired"?ids.map((userId,i)=>({id:`p${i}`,userId,bio:`bio${i}`})):
 [{id:"p0",userId:ids[0]!,bio:"bio0"},...(kind==="duplicate"?[{id:"p1",userId:ids[0]!,bio:"bio1"}]:[])]};
}
// Independent fixture oracle: no production planner, normalizer, or assembly helpers.
export function oracle(data:Fixture,v:Variant):unknown {
 return data.users.map(u=>{
  if(v==="scalar-required"&&u.nickname===null)throw new Error("oracle_required_scalar");
  const matches=data.profiles.filter(p=>p.userId===u.id).map(({id,bio})=>({id,bio}));
  if(v!=="cardinality-many"&&matches.length>1)throw new Error("oracle_duplicate_singular");
  if(v==="relation-required"&&matches.length===0)throw new Error("oracle_required_relation");
  return {...u,entries:data.entries.filter(e=>e.userId===u.id).map(({id,value})=>({id,value})),profile:v==="cardinality-many"?matches:matches[0]??null};
 });
}
