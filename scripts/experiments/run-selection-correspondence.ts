import {mkdirSync,writeFileSync,existsSync,readFileSync} from "node:fs";
import {resolve} from "node:path";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {deepStrictEqual} from "node:assert";
import {normalizeSchema,parseSchema,generateClientArtifacts,writeGeneratedClient,createUMapRuntime,MemoryConnector} from "../../src/index.ts";
import type {Connector} from "../../src/index.ts";
const output=resolve(process.argv[2]??`artifacts/paper-eval/selection-correspondence-${Date.now()}`);
if(existsSync(output))throw new Error("Choose a fresh output path");mkdirSync(output,{recursive:true});
const source=`datasource db { provider = "mongodb" url = env("UNUSED") }
type Inner { name String count Int? }
model Node {
 id Int @id
 label String
 inner Inner?
 history Inner[]
 children Child[] @relation("Children")
 @@source(db, kind: "collection", name: "nodes")
}
model Child {
 id Int @id
 nodeId Int
 value String
 node Node @relation("Children", fields: [nodeId], references: [id])
 @@source(db, kind: "collection", name: "children")
}`;
const parsed=normalizeSchema(parseSchema(source));if(!parsed.ok)throw new Error(JSON.stringify(parsed.diagnostics));
writeGeneratedClient(resolve(output,"generated"),generateClientArtifacts(parsed.schema));writeFileSync(resolve(output,"schema.umap"),source);
const witness=`import type {GeneratedUMapClient, NodeFindManyArgs, UMapPageResult} from './generated/index.ts';
type Eq<A,B>=(<T>()=>T extends A?1:2) extends (<T>()=>T extends B?1:2)?true:false;
type Assert<T extends true>=T;
export async function scalar(c:GeneratedUMapClient,flag:boolean){
 const rows=await c.node.findMany({select:{id:flag,label:true}});
 type Check=Assert<Eq<typeof rows,Array<{id?:number;label:string}>>>;
 // @ts-expect-error false can omit the id
 const always:number=rows[0]!.id;
 return rows;
}
export async function nested(c:GeneratedUMapClient,flag:boolean){
 const rows=await c.node.findMany({select:{label:true,inner:{name:flag,count:true},history:{name:flag,count:true}}});
 type Check=Assert<Eq<typeof rows,Array<{label:string;inner:{name?:string;count:number|null}|null;history:Array<{name?:string;count:number|null}>}>>>;
 return rows;
}
export async function outer(c:GeneratedUMapClient,flag:boolean){
 const rows=await c.node.findMany({select:{label:true,inner:flag,children:flag}});
 type Check=Assert<Eq<typeof rows,Array<{label:string;inner?:{name:string;count:number|null}|null;children?:Array<{id:number;nodeId:number;value:string}>}>>>;
 return rows;
}
export async function optional(c:GeneratedUMapClient,flag:true|undefined){
 const selection:{label:true;id?:true}={label:true,...(flag?{id:flag}:{})};
 const rows=await c.node.findMany({select:selection});
 type Check=Assert<Eq<typeof rows,Array<{label:string;id?:number}>>>;
 return rows;
}
export async function included(c:GeneratedUMapClient,flag:boolean){
 const rows=await c.node.findMany({include:{children:flag}});
 type Check=Assert<Eq<typeof rows,Array<{id:number;label:string;inner:{name:string;count:number|null}|null;history:Array<{name:string;count:number|null}>;children?:Array<{id:number;nodeId:number;value:string}>}>>>;
 return rows;
}
export async function whole(c:GeneratedUMapClient,args:NodeFindManyArgs){
 const rows=await c.node.findMany(args);
 const possibleId:number|undefined=rows[0]!.id;
 // @ts-expect-error a general argument can select only label
 const guaranteedId:number=rows[0]!.id;
 return rows;
}
export async function union(c:GeneratedUMapClient,args:{select:{id:true}}|{select:{label:true}}){
 const rows=await c.node.findMany(args);
 type Check=Assert<Eq<typeof rows,Array<{id:number}|{label:string}>>>;
 // @ts-expect-error not every union alternative selects id
 const guaranteedId:number=rows[0]!.id;
 return rows;
}
export async function first(c:GeneratedUMapClient,flag:boolean,id:number){
 const row=await c.node.findFirst({where:{id},select:{id:flag,label:true}});
 type Check=Assert<Eq<typeof row,{id?:number;label:string}|null>>;
 // @ts-expect-error root result may be null
 const unsafe=()=>{const label:string=row.label;return label;};
 return row;
}
export async function unique(c:GeneratedUMapClient,flag:boolean,id:number){
 const row=await c.node.findUnique({where:{id},select:{id:flag,label:true}});
 type Check=Assert<Eq<typeof row,{id?:number;label:string}|null>>;
 // @ts-expect-error dynamic id is not guaranteed even for present root
 const unsafe=()=>{const idValue:number=row!.id;return idValue;};
 return row;
}
export async function page(c:GeneratedUMapClient,flag:boolean,id:number,cursor?:string){
 const result=await c.node.page({...(id===99?{where:{id}}:{}),orderBy:{id:"asc"},take:1,...(cursor?{cursor}:{}),select:{id:flag,label:true}});
 type Check=Assert<Eq<typeof result,UMapPageResult<{id?:number;label:string}>>>;
 // @ts-expect-error cursor may be null
 const continuation:string=result.nextCursor;
 return result;
}
export function invalid(c:GeneratedUMapClient){
 // @ts-expect-error unknown top-level argument
 c.node.findMany({select:{id:true},unknownArgument:true});
 // @ts-expect-error unknown selected field
 c.node.findMany({select:{absent:true}});
 // @ts-expect-error select and include cannot coexist
 c.node.findMany({select:{id:true},include:{children:true}});
 // @ts-expect-error findUnique requires a unique predicate
 c.node.findUnique({select:{id:true}});
 // @ts-expect-error unknown field in where
 c.node.findMany({where:{absent:1}});
 // @ts-expect-error distinct requires deterministic ordering
 c.node.findMany({distinct:"label"});
}
export async function literal(c:GeneratedUMapClient){
 const rows=await c.node.findMany({select:{id:true,label:false,children:{select:{value:true}}}});
 type Check=Assert<Eq<typeof rows,Array<{id:number;children:Array<{value:string}>}>>>;
 // @ts-expect-error literal false field is excluded
 rows[0]!.label;
 // @ts-expect-error internal key is excluded
 rows[0]!.children[0]!.nodeId;
 return rows;
}
`;
writeFileSync(resolve(output,"witness.ts"),witness);
writeFileSync(resolve(output,"tsconfig.json"),JSON.stringify({compilerOptions:{target:"ESNext",module:"ESNext",moduleResolution:"Bundler",strict:true,exactOptionalPropertyTypes:true,noEmit:true,skipLibCheck:true,allowImportingTsExtensions:true},include:["witness.ts"]},null,2));
const compiler=spawnSync("bunx",["--package","typescript@7.0.2","tsc","--project",resolve(output,"tsconfig.json")],{encoding:"utf8"});writeFileSync(resolve(output,"typecheck.log"),compiler.stdout+compiler.stderr);if(compiler.status!==0)throw new Error(compiler.stdout+compiler.stderr);
const sourceRows=[{id:1,label:"a",inner:{name:"inside",count:null},history:[{name:"past",count:3}]}];
const childRows=[{id:7,nodeId:1,value:"child"}];
const connector:Connector={providerKind:"mongodb",capabilities:{equalityFilters:true,inFilters:true,comparisonFilters:true,ordering:true,pagination:true},executeRead:async plan=>plan.modelName==="Node"?sourceRows:childRows};
const Client=(await import(resolve(output,"generated/index.ts"))).GeneratedUMapClient;
const client=new Client(createUMapRuntime({schema:parsed.schema,connectors:{db:connector}}));
const functions=await import(resolve(output,"witness.ts"));const cases:unknown[]=[];
async function check(name:string,expected:unknown,actual:Promise<unknown>){const result=await actual;deepStrictEqual(result,expected);cases.push({name,passed:true,expected,actual:result});}
for(const flag of [false,true]){
 await check(`scalar-${flag}`,[{...(flag?{id:1}:{}),label:"a"}],functions.scalar(client,flag));
 await check(`nested-${flag}`,[{label:"a",inner:{...(flag?{name:"inside"}:{}),count:null},history:[{...(flag?{name:"past"}:{}),count:3}]}],functions.nested(client,flag));
 await check(`outer-${flag}`,[{label:"a",...(flag?{inner:sourceRows[0]!.inner,children:childRows}:{})}],functions.outer(client,flag));
 await check(`optional-${flag}`,[{label:"a",...(flag?{id:1}:{})}],functions.optional(client,flag?true:undefined));
 await check(`include-${flag}`,[{...sourceRows[0]!,...(flag?{children:childRows}:{})}],functions.included(client,flag));
}
await check("whole-select-label",[{label:"a"}],functions.whole(client,{select:{label:true}}));
await check("whole-default",sourceRows,functions.whole(client,{}));
await check("whole-include",[{...sourceRows[0]!,children:childRows}],functions.whole(client,{include:{children:true}}));
await check("union-id",[{id:1}],functions.union(client,{select:{id:true}}));
await check("union-label",[{label:"a"}],functions.union(client,{select:{label:true}}));
await check("literal-exact",[{id:1,children:[{value:"child"}]}],functions.literal(client));
const wrapperRows=[sourceRows[0]!,{...sourceRows[0]!,id:2,label:"b"}];
const wrapperClient=new Client(createUMapRuntime({schema:parsed.schema,connectors:{db:new MemoryConnector({providerKind:"mongodb",rowsByModel:{Node:wrapperRows,Child:childRows}})}}));
for(const flag of [false,true]){
 for(const id of [1,99]){
  const expected=id===1?{...(flag?{id:1}:{}),label:"a"}:null;
  await check(`first-${flag}-${id}`,expected,functions.first(wrapperClient,flag,id));
  await check(`unique-${flag}-${id}`,expected,functions.unique(wrapperClient,flag,id));
 }
 const result=await functions.page(wrapperClient,flag,1);
 if(typeof result.nextCursor!=="string")throw new Error("Expected nonempty continuation");
 await check(`page-first-${flag}`,{items:[{...(flag?{id:1}:{}),label:"a"}],nextCursor:result.nextCursor},Promise.resolve(result));
 await check(`page-next-${flag}`,{items:[{...(flag?{id:2}:{}),label:"b"}],nextCursor:null},functions.page(wrapperClient,flag,1,result.nextCursor));
 await check(`page-empty-${flag}`,{items:[],nextCursor:null},functions.page(wrapperClient,flag,99));
}
const files=["src/generator/client.ts","src/runtime/executor.ts","src/runtime/result-contract.ts","scripts/experiments/run-selection-correspondence.ts"];
writeFileSync(resolve(output,"report.json"),JSON.stringify({status:"passed",evidence:"canonical-connector-generated-selection-correspondence",compiler:"TypeScript 7.0.2",cases,hashes:Object.fromEntries(files.map(p=>[p,createHash("sha256").update(readFileSync(p)).digest("hex")]))},null,2));
console.log(`${cases.length} checks passed: ${output}`);
