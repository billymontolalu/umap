import {deepStrictEqual} from "node:assert";
import neo4j from "neo4j-driver";
import {normalizeSchema,parseSchema} from "../../src/index.ts";
import type {startEnvironment} from "../comparison/environment.ts";
export const edgeSchema=`datasource graph { provider = "neo4j" url = env("UNUSED") }
model Follows { id String @id @@source(graph, kind: "edge", name: "FOLLOWS") }`;
export function edgeCapability(){
 const parsed=normalizeSchema(parseSchema(edgeSchema));
 if(parsed.ok)throw new Error("Capability changed: revisit edge workload qualification");
 if(!parsed.diagnostics.some(d=>d.code==="source_provider_kind_mismatch"))throw new Error(JSON.stringify(parsed.diagnostics));
 return {status:"unsupported" as const,diagnostics:parsed.diagnostics};
}
// Native finite traversal qualification only; never timed as a UMap comparison.
export async function graphWitness(env:Awaited<ReturnType<typeof startEnvironment>>){
 const people=[1,2,3,4],follows=[[1,2],[1,3],[2,4]],likes=[[2,"r1"],[3,"r1"],[4,"r2"]] as const;
 const items=[{id:"r1",title:"Graph basics"},{id:"r2",title:"Data contracts"}];
 const details=[{_id:"r1",text:"intro"},{_id:"r2",text:"advanced"}];
 await env.cypher("UNWIND $rows AS id CREATE (:WitnessPerson {userId:id})",{rows:people.map(i=>neo4j.int(i))});
 await env.cypher("UNWIND $rows AS row CREATE (i:WitnessItem) SET i = row",{rows:items});
 await env.cypher("UNWIND $rows AS row MATCH (a:WitnessPerson {userId:row.a}), (b:WitnessPerson {userId:row.b}) CREATE (a)-[:FOLLOWS]->(b)",{rows:follows.map(([a,b])=>({a:neo4j.int(a!),b:neo4j.int(b!)}))});
 await env.cypher("UNWIND $rows AS row MATCH (a:WitnessPerson {userId:row.a}), (i:WitnessItem {id:row.id}) CREATE (a)-[:LIKES]->(i)",{rows:likes.map(([a,id])=>({a:neo4j.int(a),id}))});
 const collection=env.mongo.db("fixture").collection<{_id:string;text:string}>("witnessDetails");await collection.insertMany(details);
 const users=Array.from(await env.sql.unsafe<Array<{id:number;email:string}>>("SELECT id,email FROM users WHERE id IN (1,2,3) ORDER BY id"));
 const nativeQuery="MATCH (p:WitnessPerson)-[:FOLLOWS]->(:WitnessPerson)-[:LIKES]->(i:WitnessItem) WHERE p.userId IN $ids RETURN DISTINCT p.userId AS userId, i.id AS id, i.title AS title ORDER BY userId, id";
 const rows=(await env.cypher(nativeQuery,{ids:[1,2,3].map(i=>neo4j.int(i))})).map(r=>({userId:Number(String(r.userId)),id:String(r.id),title:String(r.title)}));
 const docs=await collection.find({_id:{$in:rows.map(r=>r.id)}}).toArray();
 const actual=users.map(u=>({id:Number(u.id),email:u.email,recommendations:rows.filter(r=>r.userId===Number(u.id)).map(r=>({id:r.id,title:r.title,text:docs.find(d=>d._id===r.id)!.text}))}));
 const expected=[1,2,3].map(id=>({id,email:`user${id}@fixture.invalid`,recommendations:items.filter(i=>follows.some(([a,b])=>a===id&&likes.some(([person,item])=>person===b&&item===i.id))).map(i=>({...i,text:details.find(d=>d._id===i.id)!.text}))}));
 deepStrictEqual(actual,expected);
 return {task:"G1-friend-liked-items",status:"native-oracle-passed",timed:false,nativeQuery,people,follows,likes,items,details,expected,actual,umap:{genericEdgeSource:edgeCapability(),fixedPath:"supported; see graph-path runner for cross-source oracle checks"},b2Graph:"implemented in graph-baseline.ts; not exercised by this historical witness",notes:"Finite edge traversal with DISTINCT duplicate-path removal, empty recommendations and SQL/Mongo enrichment. No foreign-key property substitutes for FOLLOWS/LIKES."};
}
