import {buildSchema,execute,GraphQLScalarType,validate} from "graphql";
import type {TypedDocumentNode} from "@graphql-typed-document-node/core";
import {z} from "zod";
import {readFileSync} from "node:fs";
import {OverviewDocument,FilteredPageDocument,SqlControlDocument} from "./generated.ts";
import type {OverviewQuery,FilteredPageQuery,SqlControlQuery} from "./generated.ts";
import type {NativeReads} from "../comparison/native-baseline.ts";
import type {Task} from "../comparison/workload.ts";

const safeInt=z.number().refine(Number.isSafeInteger,"Expected safe integer");
const rawInt=z.preprocess(v=>{
 const raw=typeof v==="object"&&v!==null?String(v):v;
 return typeof raw==="string"&&/^-?(0|[1-9][0-9]*)$/.test(raw)?Number(raw):raw;
},safeInt);
const rawUser=z.object({id:rawInt,email:z.string()});
const rawProfile=z.object({userId:rawInt,bio:z.string().nullish().transform(v=>v??null)});
const rawSession=z.object({userId:rawInt,id:z.string(),device:z.string()});
const userOutput=z.object({id:safeInt,email:z.string()});
const overviewOutput=userOutput.extend({profile:z.object({bio:z.string().nullable()}).nullable(),sessions:z.array(z.object({id:z.string(),device:z.string()}))});
const overviewResult:z.ZodType<OverviewQuery>=z.object({overview:z.array(overviewOutput)});
const filteredResult:z.ZodType<FilteredPageQuery>=z.object({filteredPage:z.array(userOutput)});
const sqlResult:z.ZodType<SqlControlQuery>=z.object({sqlControl:z.array(userOutput)});
const schema=buildSchema(readFileSync(new URL("./schema.graphql",import.meta.url),"utf8"));
const scalar=schema.getType("SafeInt");
if(!(scalar instanceof GraphQLScalarType))throw new Error("SafeInt missing");
scalar.serialize=v=>safeInt.parse(v);
// Trusted static operations are validated once, outside measured request execution.
for(const document of [OverviewDocument,FilteredPageDocument,SqlControlDocument]){
 const errors=validate(schema,document);if(errors.length)throw new Error(errors.map(e=>e.message).join("; "));
}
// Independent composition: no calls to nativeBaseline or any UMap runtime.
async function resolveUsers(reads:NativeReads,task:Task){
 const users=z.array(rawUser).parse(await reads.users(task==="sql-control"));
 if(task==="sql-control"||users.length===0)return users;
 const filtered=task==="filtered-page",ids=users.map(u=>u.id);
 const profiles=new Map<number,{bio:string|null}>();
 for(const p of z.array(rawProfile).parse(await reads.profiles(ids,filtered))){
  if(profiles.has(p.userId))throw new Error("B2 duplicate singular relation");
  profiles.set(p.userId,{bio:p.bio});
 }
 const sessionIds=filtered?ids.filter(id=>profiles.has(id)):ids;
 const sessions=new Map<number,Array<{id:string;device:string}>>();
 for(const s of z.array(rawSession).parse(sessionIds.length?await reads.sessions(sessionIds,filtered):[])){
  const bucket=sessions.get(s.userId)??[];bucket.push({id:s.id,device:s.device});sessions.set(s.userId,bucket);
 }
 if(filtered)return users.filter(u=>profiles.has(u.id)&&sessions.has(u.id)).slice(1,11);
 return users.map(u=>({...u,profile:profiles.get(u.id)??null,sessions:sessions.get(u.id)??[]}));
}
async function executeTyped<T,V>(document:TypedDocumentNode<T,V>,resultSchema:z.ZodType<T>,reads:NativeReads):Promise<T>{
 const result=await execute({schema,document,rootValue:{overview:()=>resolveUsers(reads,"overview"),filteredPage:()=>resolveUsers(reads,"filtered-page"),sqlControl:()=>resolveUsers(reads,"sql-control")}});
 // Fail closed, including GraphQL partial-data responses.
 if(result.errors?.length)throw new Error(result.errors.map(e=>e.message).join("; "));
 return resultSchema.parse(result.data);
}
export async function composedBaseline(reads:NativeReads,task:Task){
 if(task==="overview")return (await executeTyped(OverviewDocument,overviewResult,reads)).overview;
 if(task==="filtered-page")return (await executeTyped(FilteredPageDocument,filteredResult,reads)).filteredPage;
 return (await executeTyped(SqlControlDocument,sqlResult,reads)).sqlControl;
}
