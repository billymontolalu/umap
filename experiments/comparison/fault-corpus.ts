import { executeQuery, normalizeSchema, parseSchema } from "../../src/index.ts";
import type { ConnectorRegistry, QueryArgs } from "../../src/index.ts";
import { isDeepStrictEqual } from "node:util";
import { schemaText, oracle } from "./workload.ts";
import type { Dataset } from "./workload.ts";
import { nativeBaseline } from "./native-baseline.ts";
export type Rows = { users: Record<string,unknown>[]; profiles: Record<string,unknown>[]; sessions: Record<string,unknown>[] };
export const parsed = normalizeSchema(parseSchema(schemaText));
if(!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
export const schema=parsed.schema;
export const overviewArgs: QueryArgs={orderBy:{id:"asc"},select:{id:true,email:true,profile:{select:{bio:true}},sessions:{orderBy:{id:"asc"},select:{id:true,device:true}}}};
export const query={modelName:"User",action:"findMany" as const,args:overviewArgs};
const valid: Dataset={users:[{id:1,email:"a"},{id:2,email:"b"}],profiles:[{id:"p1",userId:1,bio:"engineer"}],sessions:[{id:"s1",userId:1,device:"mobile"},{id:"s2",userId:2,device:"desktop"}]};
export function validRows():Rows{return structuredClone(valid) as unknown as Rows}
// Canonical connector boundary replay, intentionally returning supplied rows verbatim.
// No driver decoding, remote filtering, network, or DBMS constraints are simulated.
export function replayConnectors(rows:Rows):ConnectorRegistry {
 const capabilities={equalityFilters:true,inFilters:true,comparisonFilters:true,ordering:true,pagination:true};
 return {
  sql:{providerKind:"sql",capabilities,executeRead:async()=>rows.users},
  graph:{providerKind:"neo4j",capabilities,executeRead:async()=>rows.profiles},
  mongo:{providerKind:"mongodb",capabilities,executeRead:async()=>rows.sessions},
 };
}
export type Expectation="reject"|"equal"|"wrong";
export interface FaultCase {id:string;kind:"invalid"|"control"|"semantic"|"boundary";mutate:(r:Rows)=>void;umap:Expectation;b1:Expectation;unchecked:Expectation}
const reject=(id:string,mutate:FaultCase["mutate"]):FaultCase=>({id,kind:"invalid",mutate,umap:"reject",b1:"reject",unchecked:"wrong"});
export const faultCases:FaultCase[]=[
 {id:"valid",kind:"control",mutate:()=>{},umap:"equal",b1:"equal",unchecked:"equal"},
 reject("missing-email",r=>{delete r.users[0]!.email}),
 reject("null-email",r=>{r.users[0]!.email=null}),
 reject("numeric-email",r=>{r.users[0]!.email=42}),
 reject("fractional-root-key",r=>{r.users[0]!.id=1.5}),
 reject("unsafe-root-key",r=>{r.users[0]!.id=Number.MAX_SAFE_INTEGER+1}),
 reject("missing-child-key",r=>{delete r.sessions[0]!.userId}),
 reject("null-child-key",r=>{r.sessions[0]!.userId=null}),
 reject("fractional-child-key",r=>{r.sessions[0]!.userId=1.5}),
 reject("numeric-profile-bio",r=>{r.profiles[0]!.bio=42}),
 reject("missing-session-device",r=>{delete r.sessions[0]!.device}),
 reject("numeric-session-id",r=>{r.sessions[0]!.id=42}),
 reject("duplicate-singular",r=>{r.profiles.push({id:"p2",userId:1,bio:"writer"})}),
 {id:"unselected-field",kind:"control",mutate:r=>{r.profiles[0]!.id=42},umap:"equal",b1:"equal",unchecked:"equal"},
 {id:"orphan-child",kind:"control",mutate:r=>{r.sessions.push({id:"s9",userId:999,device:"mobile"})},umap:"equal",b1:"equal",unchecked:"equal"},
 {id:"wrong-valid-email",kind:"semantic",mutate:r=>{r.users[0]!.email="incorrect"},umap:"wrong",b1:"wrong",unchecked:"wrong"},
 {id:"omitted-matching-session",kind:"semantic",mutate:r=>{r.sessions.shift()},umap:"wrong",b1:"wrong",unchecked:"wrong"},
 {id:"misassigned-valid-child-key",kind:"semantic",mutate:r=>{r.sessions[0]!.userId=2},umap:"wrong",b1:"wrong",unchecked:"wrong"},
 {id:"raw-numeric-string-key",kind:"boundary",mutate:r=>{r.sessions[0]!.userId="1"},umap:"reject",b1:"equal",unchecked:"equal"},
];
export async function evaluateFault(c:FaultCase) {
 const rows=validRows();c.mutate(rows);
 const reads={users:async()=>rows.users,profiles:async()=>rows.profiles,sessions:async()=>rows.sessions};
 const expected=oracle(valid,"overview");
 const variants={umap:()=>executeQuery(schema,replayConnectors(rows),query),b1:()=>nativeBaseline(reads,"overview"),unchecked:()=>nativeBaseline(reads,"overview",false)};
 const outcomes=[];
 for(const [variant,run] of Object.entries(variants)) {
  let outcome:Expectation,diagnostic:string|undefined;
  try {outcome=isDeepStrictEqual(await run(),expected)?"equal":"wrong"}catch(e){outcome="reject";diagnostic=String(e)}
  const required=c[variant as "umap"|"b1"|"unchecked"];
  outcomes.push({variant,outcome,required,passed:outcome===required,...(diagnostic?{diagnostic}:{})});
 }
 return {id:c.id,kind:c.kind,outcomes};
}
