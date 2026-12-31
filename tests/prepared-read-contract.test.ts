import {test,expect} from "bun:test";
import {normalizeSchema,parseSchema} from "../src/index.ts";
import {conformReadRow,prepareReadRowContract} from "../src/runtime/result-contract.ts";
const parsed=normalizeSchema(parseSchema(`
 datasource db { provider = "mongodb" url = env("UNUSED") }
 enum State { OPEN CLOSED }
 type Detail { title String count Int note String? }
 model Entry {
  id Int @id @map("_id")
  state State
  detail Detail?
  history Detail[]
  @@source(db, kind: "collection", name: "entries")
 }
`));
if(!parsed.ok)throw new Error(JSON.stringify(parsed.diagnostics));
const schema=parsed.schema;
test("prepared contract validates successive rows, preserves nested error paths, and recovers after rejection",()=>{
 const check=prepareReadRowContract(schema,"Entry",["id","state","detail.title","history.title"]);
 expect(check({id:1,state:"OPEN"})).toEqual({id:1,state:"OPEN",detail:null,history:[]});
 expect(()=>check({id:2,state:"INVALID"})).toThrow("result_enum_invalid");
 try{check({id:2,state:"CLOSED",history:[{title:"ok"},{}]});throw new Error("expected rejection")}catch(e){expect(e).toMatchObject({code:"result_required_field_missing",path:"Entry.history[1].title"})}
 expect(check({id:3,state:"CLOSED",history:[{title:"ok"}]})).toEqual({id:3,state:"CLOSED",detail:null,history:[{title:"ok"}]});
});
test("prepared contract keeps physical mapping and invokes normalization for every selected scalar",()=>{
 let calls=0;
 const check=prepareReadRowContract(schema,"Entry",["id","detail.count"],{physicalNames:true,normalizeScalar:(field,value)=>{calls++;return field.type==="Int"?Number(value):value}});
 expect(check({_id:"1",detail:{count:"2"}})).toEqual({id:1,detail:{count:2}});
 expect(check({_id:"3",detail:{count:"4"}})).toEqual({id:3,detail:{count:4}});
 expect(calls).toBe(4);
 expect(()=>check({_id:"unsafe",detail:{count:"4"}})).toThrow("result_scalar_invalid");
});
test("prepared selection is local, snapshots paths, and observes schema changes when a new fetch prepares",()=>{
 const local=structuredClone(schema),paths=["id"];
 const first=prepareReadRowContract(local,"Entry",paths);paths.push("state");
 expect(first({id:1})).toEqual({id:1});
 const second=prepareReadRowContract(local,"Entry",paths);
 expect(()=>second({id:1})).toThrow("result_required_field_missing");
 local.models.Entry!.fields.state!.arity="optional";
 expect(prepareReadRowContract(local,"Entry",paths)({id:1})).toEqual({id:1,state:null});
 expect(()=>prepareReadRowContract(schema,"Entry",paths)({id:1})).toThrow("result_required_field_missing");
});
test("whole embedded selection and one-row wrapper retain checks and fresh result containers",()=>{
 const check=prepareReadRowContract(schema,"Entry",["history"]);
 const raw={history:[{title:"a",count:1}]};
 const a=check(raw),b=check(raw);
 expect(a).toEqual(conformReadRow(schema,"Entry",["history"],raw));
 expect(a).not.toBe(b);expect(a.history).not.toBe(b.history);
 expect(()=>check({history:[{title:"a"}]})).toThrow("result_required_field_missing");
 expect(()=>check({history:[null]})).toThrow("result_list_item_null");
});
