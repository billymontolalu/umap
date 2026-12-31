import {test,expect} from "bun:test";
import {isDeepStrictEqual} from "node:util";
import {composedBaseline} from "../experiments/composed/baseline.ts";
import {faultCases,validRows} from "../experiments/comparison/fault-corpus.ts";
import {dataset,oracle,tasks} from "../experiments/comparison/workload.ts";
import type {Dataset} from "../experiments/comparison/workload.ts";
import type {} from "../experiments/composed/type-witness.ts";
for(const c of faultCases)test(`B2-G shared corpus: ${c.id}`,async()=>{
 const original=validRows(),rows=validRows();c.mutate(rows);
 const reads={users:async()=>rows.users,profiles:async()=>rows.profiles,sessions:async()=>rows.sessions};
 let outcome:string;
 try{outcome=isDeepStrictEqual(await composedBaseline(reads,"overview"),oracle(original as unknown as Dataset,"overview"))?"equal":"wrong"}catch{outcome="reject"}
 expect(outcome).toBe(c.b1);
});
test("B2-G matches all three logical tasks with batched narrowing and no N+1",async()=>{
 const d=dataset(30,10,29);
 for(const task of tasks){
  const calls:string[]=[];
  const reads={users:async(page?:boolean)=>{calls.push("users");return (page?d.users.slice(5,15):d.users).map(r=>({...r}))},
   profiles:async(ids:number[],filter:boolean)=>{calls.push("profiles");return d.profiles.filter(p=>ids.includes(p.userId)&&(!filter||p.bio==="engineer")).map(r=>({...r}))},
   sessions:async(ids:number[],filter:boolean)=>{calls.push("sessions");return d.sessions.filter(s=>ids.includes(s.userId)&&(!filter||s.device==="mobile")).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).map(r=>({...r}))}};
  expect(await composedBaseline(reads,task)).toEqual(oracle(d,task));
  expect(calls).toEqual(task==="sql-control"?["users"]:["users","profiles","sessions"]);
 }
});
import {edgeCapability} from "../experiments/composed/graph-witness.ts";
test("generic edge-source kind remains unsupported; fixed path sources are separate",()=>{
 expect(edgeCapability().status).toBe("unsupported");
});
test("B2-G SafeInt output preserves keys outside GraphQL's built-in Int range",async()=>{
 const id=Number.MAX_SAFE_INTEGER;
 const reads={users:async()=>[{id,email:"large"}],profiles:async()=>[{userId:id,bio:null}],sessions:async()=>[{userId:id,id:"s",device:"mobile"}]};
 const actual:unknown=await composedBaseline(reads,"overview");
 expect(actual).toEqual([{id,email:"large",profile:{bio:null},sessions:[{id:"s",device:"mobile"}]}]);
});
