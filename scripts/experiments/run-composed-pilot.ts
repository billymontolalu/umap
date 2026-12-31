import { composedBaseline } from "../../experiments/composed/baseline.ts";
import { graphWitness } from "../../experiments/composed/graph-witness.ts";
import { mkdirSync, existsSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { deepStrictEqual } from "node:assert";
import neo4j from "neo4j-driver";
import { createConnectorRegistryFromSchema, executeQuery, executeQueryWithTrace, normalizeSchema, parseSchema } from "../../src/index.ts";
import type { QueryArgs } from "../../src/index.ts";
import { startEnvironment } from "../../experiments/comparison/environment.ts";
import { dataset, oracle, schemaText, tasks } from "../../experiments/comparison/workload.ts";
import type { Task } from "../../experiments/comparison/workload.ts";
import { nativeBaseline } from "../../experiments/comparison/native-baseline.ts";
import type { NativeReads } from "../../experiments/comparison/native-baseline.ts";
const output = resolve(process.argv[2] ?? `artifacts/paper-eval/composed-${Date.now()}`);
if (existsSync(output)) throw new Error("Choose a new output directory");
mkdirSync(output, { recursive: true });
const hash = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const composedFiles=readdirSync("experiments/composed").filter(p=>/\.(ts|graphql|json|lock)$/.test(p)).map(p=>resolve("experiments/composed",p));
const files = [...composedFiles, import.meta.path, ...readdirSync("experiments/comparison").filter(p=>p.endsWith(".ts")).map(p=>resolve("experiments/comparison",p))];
for (const file of files) writeFileSync(resolve(output, (file.includes("/composed/")?"composed-":"")+file.split("/").at(-1)!), readFileSync(file));
const report: Record<string, unknown> = { status: "running", startedAt: new Date().toISOString(), suite: "composed-pilot-v1", warmups: 3, rounds: 9, composedPackage: JSON.parse(readFileSync("experiments/composed/package.json","utf8")),
 sourceHashes: Object.fromEntries([...files, ...readdirSync("src", { recursive:true }).filter((p):p is string=>typeof p==="string"&&p.endsWith(".ts")).map(p=>resolve("src",p))].map(p=>[p,hash(readFileSync(p))])) };
const samples: Array<{size:number;fanout:number;seed:number;task:Task;variant:string;round:number;position:number;ms:number}> = [];
const cells: Array<Record<string,unknown>> = [];
report.samples=samples; report.cells=cells;
const args: Record<Task, QueryArgs> = {
 overview: {orderBy:{id:"asc"},select:{id:true,email:true,profile:{select:{bio:true}},sessions:{orderBy:{id:"asc"},select:{id:true,device:true}}}},
 "filtered-page": {where:{profile:{bio:"engineer"},sessions:{device:"mobile"}},orderBy:{id:"asc"},skip:1,take:10,select:{id:true,email:true}},
 "sql-control": {orderBy:{id:"asc"},skip:5,take:10,select:{id:true,email:true}},
};
let env: Awaited<ReturnType<typeof startEnvironment>> | undefined;
try {
 const parsed=normalizeSchema(parseSchema(schemaText)); if(!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
 env=await startEnvironment(); report.environment=env.report;
 const {sql,mongo,graph,cypher}=env;
 const collection=mongo.db("fixture").collection<{_id:string;userId:number;device:string}>("sessions");
 await sql.unsafe("CREATE TABLE users (id INT PRIMARY KEY, email VARCHAR(255) NOT NULL)");
 await cypher("CREATE CONSTRAINT profile_user IF NOT EXISTS FOR (p:Profile) REQUIRE p.userId IS UNIQUE");
 await collection.createIndex({userId:1});
 const connectors=createConnectorRegistryFromSchema(parsed.schema,{sql:{sql:{client:sql}},mongodb:{mongo:{client:mongo,databaseName:"fixture"}},neo4j:{graph:{driver:graph,database:"neo4j"}}});
 const reads: NativeReads={
  users: async page=>Array.from(await sql.unsafe(`SELECT id,email FROM users ORDER BY id ASC${page?" LIMIT 10 OFFSET 5":""}`)),
  profiles: (ids,filter)=>cypher(`MATCH (p:Profile) WHERE p.userId IN $ids${filter?" AND p.bio = 'engineer'":""} RETURN p.userId AS userId, p.bio AS bio`,{ids:ids.map(id=>neo4j.int(id))}),
  sessions: async(ids,filter)=>(await collection.find({userId:{$in:ids},...(filter?{device:"mobile"}:{})},{projection:{_id:1,userId:1,device:1}}).sort({_id:1}).toArray()).map(r=>({id:r._id,userId:r.userId,device:r.device})),
 };
 for(const size of [30,300]) for(const fanout of [2,10]) for(const seed of [11,29]) {
  const data=dataset(size,fanout,seed);
  await sql.unsafe("DELETE FROM users"); await collection.deleteMany({}); await cypher("MATCH (p:Profile) DETACH DELETE p");
  for(const u of data.users) await sql.unsafe("INSERT INTO users (id,email) VALUES (?,?)",[u.id,u.email]);
  await cypher("UNWIND $rows AS row CREATE (p:Profile) SET p = row",{rows:data.profiles.map(p=>({...p,userId:neo4j.int(p.userId)}))});
  if(data.sessions.length) await collection.insertMany(data.sessions.map(s=>({_id:s.id,userId:s.userId,device:s.device})));
  for(const task of tasks) {
   const expected=oracle(data,task), query={modelName:"User",action:"findMany" as const,args:args[task]};
   const variants: Array<{name:string;run:()=>Promise<unknown>}> = [{name:"umap",run:()=>executeQuery(parsed.schema,connectors,query)}, {name:"b1-checked",run:()=>nativeBaseline(reads,task)}, {name:"b2-graphql",run:()=>composedBaseline(reads,task)}];
   const traced=await executeQueryWithTrace(parsed.schema,connectors,query); deepStrictEqual(traced.result,expected);
   const baselineReads: Array<{source:string;rows:number}> = [];
   const diagnosticReads: NativeReads = {
    users: async page=>{const rows=await reads.users(page);baselineReads.push({source:"mysql",rows:rows.length});return rows},
    profiles: async(ids,f)=>{const rows=await reads.profiles(ids,f);baselineReads.push({source:"neo4j",rows:rows.length});return rows},
    sessions: async(ids,f)=>{const rows=await reads.sessions(ids,f);baselineReads.push({source:"mongodb",rows:rows.length});return rows},
   };
   deepStrictEqual(await nativeBaseline(diagnosticReads,task),expected);
   const b1Reads=structuredClone(baselineReads);baselineReads.length=0;
   deepStrictEqual(await composedBaseline(diagnosticReads,task),expected);
   deepStrictEqual(baselineReads,b1Reads);
   cells.push({b2Reads:structuredClone(baselineReads),baselineReads:b1Reads,size,fanout,seed,task,users:data.users.length,profiles:data.profiles.length,sessions:data.sessions.length,expectedHash:hash(JSON.stringify(expected)),resultRows:expected.length,umapFetches:traced.trace.events.filter(e=>e.kind==="fetch")});
   for(let round=-3;round<9;round++) for(let position=0;position<3;position++) {
    const variant=variants[(round+3+position+seed)%3]!;
    const start=performance.now(); const actual=await variant.run(); const ms=performance.now()-start;
    deepStrictEqual(actual,expected); // correctness check intentionally outside timing
    if(round>=0) samples.push({size,fanout,seed,task,variant:variant.name,round,position,ms});
   }
   console.log(`PASS size=${size} fanout=${fanout} seed=${seed} ${task}`);
  }
 }
 report.graphWitness=await graphWitness(env);
 report.status="passed";
 const summaries=[];
 for(const cell of cells) for(const variant of ["umap","b1-checked","b2-graphql"]) {
  const values=samples.filter(s=>s.size===cell.size&&s.fanout===cell.fanout&&s.seed===cell.seed&&s.task===cell.task&&s.variant===variant).map(s=>s.ms).sort((a,b)=>a-b);
  const q=(p:number)=>{const i=(values.length-1)*p,l=Math.floor(i);return values[l]!+(values[Math.ceil(i)]!-values[l]!)*(i-l)};
  summaries.push({size:cell.size,fanout:cell.fanout,seed:cell.seed,task:cell.task,variant,n:values.length,medianMs:q(.5),q1Ms:q(.25),q3Ms:q(.75)});
 }
 report.summaries=summaries;
} catch(error) {report.status="failed";report.error=String(error);process.exitCode=1;console.error(error);}
finally {if(env) await env.close();report.finishedAt=new Date().toISOString();writeFileSync(resolve(output,"report.json"),JSON.stringify(report,null,2));console.log(output);}
