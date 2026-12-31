import {readFileSync,writeFileSync,mkdirSync,existsSync,readdirSync} from "node:fs";
import {resolve} from "node:path";
import {createHash} from "node:crypto";
import {deepStrictEqual,ok} from "node:assert";
import {spawnSync} from "node:child_process";
import {Long} from "mongodb";
import neo4j from "neo4j-driver";
import {normalizeSchema,parseSchema,createConnectorRegistryFromSchema,createUMapRuntime,generateClientArtifacts,writeGeneratedClient} from "../../src/index.ts";
import {startEnvironment} from "../../experiments/comparison/environment.ts";
import {variants,schemaFor,args,fixture,oracle} from "../../experiments/schema-changes/contract.ts";
import type {Variant,Fixture} from "../../experiments/schema-changes/contract.ts";
import {runComposition,generatedTypes,sdl,operation} from "../../experiments/composed/schema-change-baseline.ts";
import type {RawRows} from "../../experiments/composed/schema-change-baseline.ts";
const output=resolve(process.argv[2]??`artifacts/paper-eval/schema-changes-${Date.now()}`);
if(existsSync(output))throw new Error("Choose a fresh output path");mkdirSync(output,{recursive:true});
const json=(v:unknown)=>JSON.stringify(v,(_,x)=>typeof x==="bigint"?{$bigint:String(x)}:x,2);
const cases:Array<Record<string,unknown>>=[];
const report:Record<string,unknown>={status:"running",startedAt:new Date().toISOString(),evidence:"live-generated-client-schema-changes",cases};
function save(){writeFileSync(resolve(output,"report.json"),json(report));}
async function equal(name:string,expected:unknown,run:()=>Promise<unknown>){
 const actual=await run();deepStrictEqual(actual,expected);cases.push({name,outcome:"equal",passed:true,expected,actual});save();
}
async function rejects(name:string,pattern:RegExp,run:()=>Promise<unknown>){
 try{await run()}catch(e){const error=String(e);const code=e instanceof Error && "code" in e?String(e.code):"";ok(pattern.test(code+" "+error),`${name}: unexpected error ${error}`);cases.push({name,outcome:"rejected",passed:true,code,error});save();return}
 throw new Error(`${name}: expected rejection`);
}
const files=["scripts/experiments/run-schema-changes.ts","experiments/schema-changes/contract.ts","experiments/composed/schema-change-baseline.ts","experiments/comparison/environment.ts","experiments/composed/package.json","experiments/composed/bun.lock",...readdirSync("src",{recursive:true}).filter((p):p is string=>typeof p==="string"&&p.endsWith(".ts")).map(p=>`src/${p}`)];
report.hashes=Object.fromEntries(files.map(p=>[p,createHash("sha256").update(readFileSync(p)).digest("hex")]));
for(const p of files){const dest=resolve(output,"source",p);mkdirSync(resolve(dest,".."),{recursive:true});writeFileSync(dest,readFileSync(p));}
let env:Awaited<ReturnType<typeof startEnvironment>>|undefined;
try{
 const compiled=variants.map(v=>{const x=normalizeSchema(parseSchema(schemaFor(v)));if(!x.ok)throw new Error(json(x.diagnostics));return [v,x.schema] as const;});
 const schemas=Object.fromEntries(compiled);
 const witness:string[]=['type Assert<T extends true> = T;', 'type Equal<A,B> = (<T>()=>T extends A?1:2) extends (<T>()=>T extends B?1:2) ? true:false;'];
 for(const [i,v] of variants.entries()){
  const dir=resolve(output,v);mkdirSync(dir,{recursive:true});writeFileSync(resolve(dir,"schema.umap"),schemaFor(v));
  writeGeneratedClient(resolve(dir,"generated"),generateClientArtifacts(schemas[v]!));
  writeFileSync(resolve(dir,"b2.ts"),await generatedTypes(v));writeFileSync(resolve(dir,"b2.graphql"),sdl(v)+'\n'+operation);
  const key=v==="key-bigint"?"bigint":"number",nick=v==="scalar-required"?"string":"string|null",prof=v==="cardinality-many"?"Array<{id:string;bio:string}>":v==="relation-required"?"{id:string;bio:string}":"{id:string;bio:string}|null";
  witness.push(`import type {GeneratedUMapClient as Client${i}} from './${v}/generated/index.ts';`, `import type {ChangeQuery as B${i}} from './${v}/b2.ts';`,
   `type Expected${i} = {id:${key};nickname:${nick};entries:Array<{id:string;value:string}>;profile:${prof}};`,
   `export async function w${i}(c:Client${i}){const rows=await c.user.findMany(${JSON.stringify(args)});`,
   `type U = Assert<Equal<typeof rows,Array<Expected${i}>>>;type B = Assert<Equal<B${i}['users'],Array<Expected${i}>>>;`,
   '// @ts-expect-error internal join keys must not leak into selected public payload', 'rows[0]!.entries[0]!.userId;',
   `const first=await c.user.findFirst(${JSON.stringify(args)});type First = Assert<Equal<typeof first,Expected${i}|null>>;`,
   `const unique=await c.user.findUnique({where:{id:${v==="key-bigint"?"1n":"1"}},select:${JSON.stringify(args.select)}});type Unique = Assert<Equal<typeof unique,Expected${i}|null>>;`,
   '// @ts-expect-error stale/wrong key host type is rejected by the generated query surface',
   `await c.user.findUnique({where:{id:${v==="key-bigint"?"1":"1n"}}});return rows;}`);
 }
 witness.push(`import type {GeneratedUMapClient as DynamicClient} from './before/generated/index.ts';
export async function dynamicSelections(c:DynamicClient,flag:boolean,maybe:true|undefined){
 const rows=await c.user.findMany({select:{id:flag,nickname:true,profile:flag,entries:maybe}});
 type Dynamic = Assert<Equal<typeof rows[number]['id'],number|undefined>>;
 const id:number|undefined=rows[0]!.id;
 // @ts-expect-error boolean=false can omit id
 const alwaysId:number=rows[0]!.id;
 // @ts-expect-error a dynamic relation may be absent
 const alwaysProfile:{id:string;userId:number;bio:string}|null=rows[0]!.profile;
 // @ts-expect-error undefined selection may omit entries
 const alwaysEntries:Array<{id:string;userId:number;value:string}>=rows[0]!.entries;
 const included=await c.user.findMany({include:{profile:flag}});
 const rootId:number=included[0]!.id;
 // @ts-expect-error dynamic include does not guarantee relation presence
 const includedProfile:{id:string;userId:number;bio:string}|null=included[0]!.profile;
 return {rows,included};
}`);
 witness.push(`declare const before:B0['users'][number];declare const required:B1['users'][number];declare const big:B3['users'][number];declare const many:B4['users'][number];`,
 '// @ts-expect-error optional to required requires narrowing','const requiredName:string=before.nickname;',
 '// @ts-expect-error bigint cannot be consumed as number','const oldKey:number=big.id;',
 '// @ts-expect-error a list cannot be consumed as a singular profile','const oldProfile:{id:string;bio:string}|null=many.profile;',
 'const currentName:string=required.nickname;');
 writeFileSync(resolve(output,"witness.ts"),witness.join('\n'));
 writeFileSync(resolve(output,"tsconfig.json"),json({compilerOptions:{target:"ESNext",module:"ESNext",moduleResolution:"Bundler",strict:true,noEmit:true,skipLibCheck:true,allowImportingTsExtensions:true},include:["witness.ts"]}));
 const typecheck=spawnSync("bunx",["--package","typescript@7.0.2","tsc","--project",resolve(output,"tsconfig.json")],{encoding:"utf8"});
 writeFileSync(resolve(output,"typecheck.log"),typecheck.stdout+typecheck.stderr);if(typecheck.status!==0)throw new Error("Generated correspondence typecheck failed: "+typecheck.stdout+typecheck.stderr);
 report.compile={passed:true,variants:variants.length,assertions:"exact selected shapes for UMap and B2, nullable root wrappers, hidden-key exclusion, wrong key input, stale consumers",compiler:spawnSync("bunx",["--package","typescript@7.0.2","tsc","--version"],{encoding:"utf8"}).stdout.trim()};
 env=await startEnvironment();report.environment=env.report;const {sql,mongo,graph,cypher}=env;
 const clients:Record<string,Record<"user"|"entry"|"profile",{findMany:(args:unknown)=>Promise<unknown>;findFirst:(args:unknown)=>Promise<unknown>;findUnique:(args:unknown)=>Promise<unknown>;page:(args:unknown)=>Promise<{items:unknown[];nextCursor:string|null}>}>>={};
 for(const v of variants){const schema=schemas[v]!;const connectors=createConnectorRegistryFromSchema(schema,{sql:{sql:{client:sql}},mongodb:{mongo:{client:mongo,databaseName:"fixture"}},neo4j:{graph:{driver:graph,database:"neo4j"}}});const Client=(await import(resolve(output,v,"generated/index.ts"))).GeneratedUMapClient;clients[v]=new Client(createUMapRuntime({schema,connectors}));}
 // Test every unequal generated-client/runtime schema pair before executing queries.
 for(const clientVariant of variants){
  const Client=(await import(resolve(output,clientVariant,"generated/index.ts"))).GeneratedUMapClient;
  for(const runtimeVariant of variants){
   if(clientVariant===runtimeVariant)continue;
   await rejects(`identity-${clientVariant}-vs-${runtimeVariant}`,/umap_contract_mismatch/,async()=>
    new Client(createUMapRuntime({schema:schemas[runtimeVariant]!,connectors:{}})));
  }
 }
 report.identityMatrix={variants:variants.length,mismatchedPairsRejected:20,matchedPairsUsedByLiveQueries:5,scope:"constructor guard; mismatched pairs have no connectors"};
 const docs=mongo.db("fixture").collection<{_id:string;userId:number|Long;value:string}>("change_entries");
 async function seed(data:Fixture){
  await sql.unsafe("DROP TABLE IF EXISTS change_users");await sql.unsafe("CREATE TABLE change_users (id BIGINT PRIMARY KEY, nickname VARCHAR(100) NULL)");
  for(const u of data.users)await sql.unsafe("INSERT INTO change_users VALUES (?,?)",[String(u.id),u.nickname]);
  await docs.deleteMany({});if(data.entries.length)await docs.insertMany(data.entries.map(({id,userId,...r})=>({_id:id,userId:typeof userId==="bigint"?Long.fromString(String(userId)):userId,...r})));
  await cypher("MATCH (p:ChangeProfile) DETACH DELETE p");
  for(const p of data.profiles)await cypher("CREATE (:ChangeProfile {id:$id,userId:$userId,bio:$bio})",{...p,userId:neo4j.int(String(p.userId))});
 }
 async function load():Promise<RawRows>{
  const users=Array.from(await sql.unsafe<Array<Record<string,unknown>>>("SELECT CAST(id AS CHAR) AS id,nickname FROM change_users ORDER BY id+0"));
  const entries=(await docs.find({}).sort({_id:1}).toArray()).map(d=>({id:d._id,userId:Long.isLong(d.userId)?d.userId.toString():d.userId,value:d.value}));
  const profiles=(await cypher("MATCH (p:ChangeProfile) RETURN p.id AS id,p.userId AS userId,p.bio AS bio ORDER BY id")).map(p=>({...p,userId:String(p.userId)}));
  return {users,entries,profiles};
 }
 async function compare(name:string,data:Fixture,v:Variant){const expected=oracle(data,v);await equal(name+"-umap",expected,()=>clients[v]!.user.findMany(args));await equal(name+"-b2",expected,async()=>runComposition(await load(),v));}
 let data=fixture("base");await seed(data);await compare("before",data,"before");
 await equal("dynamic-false-field-omitted",[{nickname:"name0"},{nickname:null}],()=>clients.before!.user.findMany({orderBy:{id:"asc"},select:{id:false,nickname:true,profile:false,entries:undefined}}));
 await equal("dynamic-true-field-present",data.users,()=>clients.before!.user.findMany({orderBy:{id:"asc"},select:{id:true,nickname:true}}));
 for(const v of ["scalar-required","relation-required"] as const){
  await rejects(v+"-old-data-umap",v==="scalar-required"?/result_required_field_missing/:/runtime_required_relation_missing/,()=>clients[v]!.user.findMany(args));
  await rejects(v+"-old-data-b2",v==="scalar-required"?/expected string/:/b2_required_relation/,async()=>runComposition(await load(),v));
 }
 // Required unselected scalar does not poison the selected result contract.
 await equal("required-unselected-field",[{id:1},{id:2}],()=>clients["scalar-required"]!.user.findMany({orderBy:{id:"asc"},select:{id:true}}));
 data=fixture("repaired");await seed(data);
 for(const v of ["scalar-required","relation-required"] as const){await compare(v+"-repaired",data,v);await equal(v+"-b2-stale-weaker-output-accepts",oracle(data,v),async()=>runComposition(await load(),v,"old-output"));}
 // Widening to nullable/list remains backward-compatible on this repaired dataset.
 await compare("nullable-after-repair",data,"before");
 data=fixture("duplicate");await seed(data);await compare("cardinality-many-zero-and-two",data,"cardinality-many");
 await rejects("many-to-singular-umap",/runtime_singular_relation_multiple_rows/,()=>clients.before!.user.findMany(args));
 await rejects("many-to-singular-b2",/b2_duplicate_singular/,async()=>runComposition(await load(),"before"));
 await rejects("b2-many-partial-old-resolver",/b2_duplicate_singular/,async()=>runComposition(await load(),"cardinality-many","old-resolver"));
 await rejects("b2-many-partial-old-output",/expected object/,async()=>runComposition(await load(),"cardinality-many","old-output"));
 data=fixture("repaired");await seed(data);await compare("cardinality-many-one",data,"cardinality-many");
 data=fixture("bigint");await seed(data);await compare("key-bigint-adjacent-exact",data,"key-bigint");
 await rejects("stale-int-schema-umap",/scalar|integer|Int|numeric/i,()=>clients.before!.user.findMany(args));
 await rejects("stale-int-schema-b2",/b2_unsafe_key/,async()=>runComposition(await load(),"before"));
 await rejects("b2-bigint-partial-decoder",/b2_unsafe_key/,async()=>runComposition(await load(),"key-bigint","old-key-decoder"));
 await rejects("b2-bigint-partial-output",/expected number/,async()=>runComposition(await load(),"key-bigint","old-output"));
 // A one-sided schema edit must fail rather than silently lose declared-key matches.
 const mixed=normalizeSchema(parseSchema(schemaFor("before").replace('id Int @id','id BigInt @id')));
 if(!mixed.ok){cases.push({name:"one-sided-key-domain-schema",passed:true,outcome:"rejected",diagnostics:mixed.diagnostics});}
 else {const connectors=createConnectorRegistryFromSchema(mixed.schema,{sql:{sql:{client:sql}},mongodb:{mongo:{client:mongo,databaseName:"fixture"}},neo4j:{graph:{driver:graph,database:"neo4j"}}});await rejects("one-sided-key-domain-runtime",/join|key|type/i,()=>createUMapRuntime({schema:mixed.schema,connectors}).findMany("User",args));}
 const expected=oracle(data,"key-bigint") as unknown[];
 await equal("bigint-first-wrapper",expected[0],()=>clients["key-bigint"]!.user.findFirst(args));
 await equal("bigint-unique-wrapper",expected[1],()=>clients["key-bigint"]!.user.findUnique({where:{id:9007199254740993n},select:args.select}));
 await equal("bigint-absent-first",null,()=>clients["key-bigint"]!.user.findFirst({where:{id:99n},select:{id:true}}));
 await equal("bigint-absent-unique",null,()=>clients["key-bigint"]!.user.findUnique({where:{id:99n},select:{id:true}}));
 // Native cross-source pages: SQL root, document children, graph singular child.
 // Expected values come from the fixture oracle, not the production pagination code.
 for(const kind of ["base","bigint"] as const){
  const v=kind==="bigint"?"key-bigint":"before";
  const pageData=fixture(kind);await seed(pageData);
  const expectedRows=oracle(pageData,v) as Array<Record<string,unknown>>;
  for(const includeId of [false,true]){
   const pageArgs={orderBy:{id:"asc"},take:1,select:{...args.select,id:includeId}};
   const payloads=expectedRows.map(row=>{const {id,...rest}=row;return includeId?row:rest;});
   const first=await clients[v]!.user.page(pageArgs);
   ok(typeof first.nextCursor==="string"&&first.nextCursor.length>0,"Expected continuation cursor");
   await equal(`native-page-${kind}-${includeId}-first`,{items:[payloads[0]],nextCursor:first.nextCursor},async()=>first);
   await equal(`native-page-${kind}-${includeId}-next`,{items:[payloads[1]],nextCursor:null},()=>clients[v]!.user.page({...pageArgs,cursor:first.nextCursor}));
   await equal(`native-page-${kind}-${includeId}-empty`,{items:[],nextCursor:null},()=>clients[v]!.user.page({...pageArgs,where:{id:kind==="bigint"?99n:99}}));
  }
 }
 for(const kind of ["base","bigint"] as const){
  const v=kind==="bigint"?"key-bigint":"before";
  const pageData=fixture(kind);
  // Ensure both graph roots exist, including for the BigInt fixture.
  pageData.profiles=pageData.users.map((u,i)=>({id:`p${i}`,userId:u.id,bio:`bio${i}`}));
  await seed(pageData);
  for(const root of ["entry","profile"] as const){
   const roots=root==="entry"?pageData.entries:pageData.profiles;
   const valueField=root==="entry"?"value":"bio";
   const relatedField=root==="entry"?"profile":"entries";
   const nested=root==="entry"?{select:{bio:true}}:{orderBy:{id:"asc"},select:{value:true}};
   for(const includeId of [false,true]){
    const query={orderBy:{id:"asc"},take:1,select:{id:includeId,[valueField]:true,user:{select:{nickname:true,[relatedField]:nested}}}};
    const expected=roots.map(row=>{
     const user=pageData.users.find(u=>u.id===row.userId)!;
     const related=root==="entry"?{bio:pageData.profiles.find(p=>p.userId===user.id)!.bio}:pageData.entries.filter(e=>e.userId===user.id).map(e=>({value:e.value}));
     return {...(includeId?{id:row.id}:{}),[valueField]:valueField==="value"?(row as Fixture["entries"][number]).value:(row as Fixture["profiles"][number]).bio,user:{nickname:user.nickname,[relatedField]:related}};
    });
    const first=await clients[v]![root].page(query);
    ok(typeof first.nextCursor==="string"&&first.nextCursor.length>0,"Expected continuation cursor");
    await equal(`native-${root}-page-${kind}-${includeId}-first`,{items:[expected[0]],nextCursor:first.nextCursor},async()=>first);
    await equal(`native-${root}-page-${kind}-${includeId}-next`,{items:[expected[1]],nextCursor:null},()=>clients[v]![root].page({...query,cursor:first.nextCursor}));
    await equal(`native-${root}-page-${kind}-${includeId}-empty`,{items:[],nextCursor:null},()=>clients[v]![root].page({...query,where:{id:"missing"}}));
   }
  }
 }
 report.nativePages={cases:36,roots:["mysql","mongodb","neo4j"],keyDomains:["Int","BigInt"],selectionId:[false,true],scope:"two-row static fixture; first/next/empty pages; no concurrent writes"};
 report.status="passed";
}catch(e){report.status="failed";report.error=String(e);process.exitCode=1;console.error(e)}finally{if(env)await env.close();report.finishedAt=new Date().toISOString();save();console.log(output)}
