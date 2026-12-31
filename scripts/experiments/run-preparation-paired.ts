import {executeQuery as before,executeQueryWithTrace as traceBefore} from "../../replay/before/src/index.ts";
import {executeQuery as after,executeQueryWithTrace as traceAfter} from "../../replay/after/src/index.ts";
import {schema,query,replayConnectors,faultCases,validRows} from "../../experiments/comparison/fault-corpus.ts";
import {dataset,oracle} from "../../experiments/comparison/workload.ts";
import type {Rows} from "../../experiments/comparison/fault-corpus.ts";
import {deepStrictEqual} from "node:assert";
import {mkdirSync,existsSync,writeFileSync,readFileSync,readdirSync} from "node:fs";
import {resolve} from "node:path";
import {createHash} from "node:crypto";
const output=resolve(process.argv[2]??`artifacts/paper-eval/preparation-paired-${Date.now()}`);
if(existsSync(output))throw new Error("Choose a new output directory");mkdirSync(output,{recursive:true});
const report:Record<string,unknown>={status:"running",evidence:"paired-canonical-replay-not-live",startedAt:new Date().toISOString(),bun:Bun.version,warmups:6,rounds:30,batch:10};
const hash=(s:Buffer)=>createHash("sha256").update(s).digest("hex");
report.sourceHashes=Object.fromEntries(["replay/after/src","replay/before/src","experiments/comparison"].flatMap(root=>readdirSync(root,{recursive:true}).filter((p):p is string=>typeof p==="string"&&p.endsWith(".ts")).map(p=>resolve(root,p))).map(p=>[p,hash(readFileSync(p))]));
writeFileSync(resolve(output,"runner.ts"),readFileSync(import.meta.path));
const samples:Array<{size:number;variant:string;round:number;position:number;ms:number}>=[],checks:unknown[]=[];report.samples=samples;report.checks=checks;
async function outcome(run:()=>Promise<unknown>){try{return {accepted:true,value:await run()}}catch(e){return {accepted:false,code:(e as {code?:string}).code,path:(e as {path?:string}).path,message:String(e)}}}
try{
 for(const c of faultCases){const rows=validRows();c.mutate(rows);const a=await outcome(()=>before(schema,replayConnectors(rows),query)),b=await outcome(()=>after(schema,replayConnectors(rows),query));deepStrictEqual(b,a);checks.push({case:c.id,equal:true,accepted:a.accepted})}
 // Also cover the zero-row path, where no row checks should be needed.
 deepStrictEqual(await after(schema,replayConnectors({users:[],profiles:[],sessions:[]}),query),await before(schema,replayConnectors({users:[],profiles:[],sessions:[]}),query));
 checks.push({case:"empty-root",equal:true});
 for(const size of [30,300]){
  const data=dataset(size,10,29),rows:Rows={users:data.users.map(x=>({...x})),profiles:data.profiles.map(x=>({...x})),sessions:data.sessions.map(x=>({...x})).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)};
  const expected=oracle(data,"overview"),connectors=replayConnectors(rows),originalRows=JSON.stringify(rows);
  const a=await traceBefore(schema,connectors,query),b=await traceAfter(schema,connectors,query);deepStrictEqual(b,a);checks.push({size,equalTraceAndResult:true});
  const variants=[{name:"before",run:()=>before(schema,connectors,query)},{name:"after",run:()=>after(schema,connectors,query)}];
  for(let round=-6;round<30;round++)for(let position=0;position<2;position++){
   const v=variants[(round+6+position)%2]!,results:unknown[]=[];
   const t=performance.now();for(let i=0;i<10;i++)results.push(await v.run());const ms=(performance.now()-t)/10;
   for(const r of results)deepStrictEqual(r,expected);
   if(round>=0)samples.push({size,variant:v.name,round,position,ms});
  }
  deepStrictEqual(JSON.stringify(rows),originalRows);
 }
 const summaries=[];
 for(const size of [30,300])for(const variant of ["before","after"]){
  const v=samples.filter(s=>s.size===size&&s.variant===variant).map(s=>s.ms).sort((a,b)=>a-b);
  const q=(p:number)=>{const i=(v.length-1)*p,l=Math.floor(i);return v[l]!+(v[Math.ceil(i)]!-v[l]!)*(i-l)};
  summaries.push({size,variant,n:v.length,medianMs:q(.5),q1Ms:q(.25),q3Ms:q(.75)});
 }
 report.summaries=summaries;report.status="passed";
}catch(e){report.status="failed";report.error=String(e);process.exitCode=1;console.error(e)}finally{report.finishedAt=new Date().toISOString();writeFileSync(resolve(output,"report.json"),JSON.stringify(report,null,2));console.log(output)}
