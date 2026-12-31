import {buildSchema,execute,parse,GraphQLScalarType} from "graphql";
import {z} from "zod";
import {codegen} from "@graphql-codegen/core";
import * as typescript from "@graphql-codegen/typescript";
import * as operations from "@graphql-codegen/typescript-operations";
import type {Variant} from "../schema-changes/contract.ts";
export const operation=`query Change { users { id nickname entries { id value } profile { id bio } } }`;
export function sdl(v:Variant){return `scalar Key
type Entry { id: String! value: String! }
type Profile { id: String! bio: String! }
type User { id: Key! nickname: String${v==="scalar-required"?"!":""} entries: [Entry!]! profile: ${v==="cardinality-many"?"[Profile!]!":v==="relation-required"?"Profile!":"Profile"} }
type Query { users: [User!]! }`;}
export interface RawRows {users:Record<string,unknown>[];entries:Record<string,unknown>[];profiles:Record<string,unknown>[]}
function key(value:unknown,v:Variant){
 // Driver wrappers are converted by loadNative. Reject already-rounded numbers.
 if(typeof value==="number"&&!Number.isSafeInteger(value))throw new Error("b2_unsafe_key");
 if(!["number","string","bigint"].includes(typeof value)||! /^-?\d+$/.test(String(value)))throw new Error("b2_invalid_key");
 const exact=BigInt(String(value));
 if(v==="key-bigint")return exact;
 const n=Number(exact);if(!Number.isSafeInteger(n))throw new Error("b2_unsafe_key");return n;
}
export function outputContract(v:Variant){
 const k=v==="key-bigint"?z.bigint():z.number().refine(Number.isSafeInteger);
 const profile=z.object({id:z.string(),bio:z.string()});
 return z.array(z.object({id:k,nickname:v==="scalar-required"?z.string():z.string().nullable(),entries:z.array(z.object({id:z.string(),value:z.string()})),profile:v==="cardinality-many"?z.array(profile):v==="relation-required"?profile:profile.nullable()}));
}
export async function runComposition(raw:RawRows,v:Variant,partial?:"old-output"|"old-resolver"|"old-key-decoder"){
 const decoder=partial==="old-key-decoder"?"before":v;
 const k=(x:unknown)=>key(x,decoder);
 const users=raw.users.map(r=>({id:k(r.id),nickname:(v==="scalar-required"?z.string():z.string().nullable()).parse(r.nickname)}));
 const entries=raw.entries.map(r=>({id:z.string().parse(r.id),userId:k(r.userId),value:z.string().parse(r.value)}));
 const profiles=raw.profiles.map(r=>({id:z.string().parse(r.id),userId:k(r.userId),bio:z.string().parse(r.bio)}));
 const schema=buildSchema(sdl(v));const scalar=schema.getType("Key") as GraphQLScalarType;
 scalar.serialize=(x:unknown)=>{const expected=v==="key-bigint"?"bigint":"number";if(typeof x!==expected)throw new Error("b2_wrong_key_host_type");return x;};
 const rows=users.map(u=>{
  const ps=profiles.filter(p=>p.userId===u.id).map(({id,bio})=>({id,bio}));
  const many=v==="cardinality-many"&&partial!=="old-resolver";
  if(!many&&ps.length>1)throw new Error("b2_duplicate_singular");
  if(v==="relation-required"&&ps.length===0)throw new Error("b2_required_relation");
  return {...u,entries:entries.filter(e=>e.userId===u.id).map(({id,value})=>({id,value})),profile:many?ps:ps[0]??null};
 });
 const result=await execute({schema,document:parse(operation),rootValue:{users:()=>rows}});
 if(result.errors?.length)throw new Error(result.errors.map(e=>e.message).join(";"));
 return outputContract(partial==="old-output"?"before":v).parse(result.data?.users);
}
export async function generatedTypes(v:Variant){return codegen({filename:"b2.ts",schema:parse(sdl(v)),documents:[{location:"change.graphql",document:parse(operation)}],config:{avoidOptionals:true,skipTypename:true,useTypeImports:true,scalars:{Key:{input:v==="key-bigint"?"bigint":"number",output:v==="key-bigint"?"bigint":"number"}}},plugins:[{typescript:{}},{operations:{}}],pluginMap:{typescript,operations}});}
