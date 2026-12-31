import { test, expect } from "bun:test";
import { dataset, oracle, tasks } from "../experiments/comparison/workload.ts";
import { nativeBaseline } from "../experiments/comparison/native-baseline.ts";
import type { NativeReads } from "../experiments/comparison/native-baseline.ts";
test("batched baseline agrees with independent oracle across seed/fanout and missing relations",async()=>{
 for(const seed of [11,29]) for(const fanout of [2,10]) {
  const d=dataset(30,fanout,seed);
  const reads:NativeReads={users:async page=>(page?d.users.slice(5,15):d.users).map(x=>({...x})),profiles:async(ids,f)=>d.profiles.filter(p=>ids.includes(p.userId)&&(!f||p.bio==="engineer")).map(x=>({...x})),sessions:async(ids,f)=>d.sessions.filter(s=>ids.includes(s.userId)&&(!f||s.device==="mobile")).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).map(x=>({...x}))};
  for(const task of tasks) expect(await nativeBaseline(reads,task)).toEqual(oracle(d,task));
 }
});
test("checked baseline rejects malformed values while ablation does not",async()=>{
 const reads:NativeReads={users:async()=>[{id:1,email:42}],profiles:async()=>[],sessions:async()=>[]};
 await expect(nativeBaseline(reads,"overview")).rejects.toThrow("invalid String");
 expect(await nativeBaseline(reads,"overview",false) as unknown).toEqual([{id:1,email:42,profile:null,sessions:[]}]);
});
test("checked baseline rejects unsafe keys and duplicate singular relation",async()=>{
 const reads:NativeReads={users:async()=>[{id:Number.MAX_SAFE_INTEGER+1,email:"x"}],profiles:async()=>[],sessions:async()=>[]};
 await expect(nativeBaseline(reads,"overview")).rejects.toThrow("invalid Int");
 reads.users=async()=>[{id:1,email:"x"}];reads.profiles=async()=>[{userId:1,bio:null},{userId:1,bio:"x"}];
 await expect(nativeBaseline(reads,"overview")).rejects.toThrow("duplicate singular");
});
test("filtered baseline narrows session fetch to matching profile keys before pagination",async()=>{
 let sessionKeys:number[]=[];
 const reads:NativeReads={
  users:async()=>[{id:1,email:"a"},{id:2,email:"b"},{id:3,email:"c"}],
  profiles:async()=>[{userId:2,bio:"engineer"},{userId:3,bio:"engineer"}],
  sessions:async(ids)=>{sessionKeys=ids;return [{userId:2,id:"s2",device:"mobile"},{userId:3,id:"s3",device:"mobile"}]},
 };
 expect(await nativeBaseline(reads,"filtered-page")).toEqual([{id:3,email:"c"}]);
 expect(sessionKeys).toEqual([2,3]);
});
