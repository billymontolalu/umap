import { graphLive } from '../../experiments/public-movielens/graph-live.ts';
import { generatedWitness } from '../../experiments/public-movielens/generated-witness.ts';
import { movieLensNative } from '../../experiments/public-movielens/native-baseline.ts';
import type { Reads, Specification } from '../../experiments/public-movielens/native-baseline.ts';
import { movieLensGraphQL } from '../../experiments/composed/movielens/baseline.ts';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { deepStrictEqual, strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import neo4j, { type Integer } from 'neo4j-driver';
import { startEnvironment } from '../../experiments/comparison/environment.ts';
import { parseSchema, normalizeSchema, createConnectorRegistryFromSchema, executeQueryWithTrace, executeQuery } from '../../src/index.ts';
import type { QueryArgs } from '../../src/index.ts';
const [preparedArg, archiveArg, outputArg] = process.argv.slice(2);
if (!preparedArg || !archiveArg || !outputArg) throw new Error('Usage: bun scripts/experiments/run-public-movielens.ts <prepared-dir> <original-zip> <fresh-output>');
const witnessOnly=process.argv.includes('--witness-only');
const graphOnly=process.argv.includes('--graph-only');
const prepared = resolve(preparedArg), output = resolve(outputArg);
assert(!existsSync(output), 'Choose fresh output'); mkdirSync(output, {recursive:true});
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const read = (name:string) => readFileSync(resolve(prepared,name));
const provenance = JSON.parse(read('report.json').toString());
const report: Record<string,unknown> = {status:'running', startedAt:new Date().toISOString(), suite:'movielens-comparison-v1', scope:'Full ingest; five queries x three implementations; 3 warmups and 9 measured rounds per cell; same-host pilot, not general superiority',warmups:3,rounds:9, preparation:provenance};
const cases: unknown[]=[]; report.cases=cases;
const sources=[import.meta.path,'experiments/public-movielens/oracle.py','experiments/public-movielens/schema.umap','experiments/comparison/environment.ts','tests/real-db-testkit.ts','package.json','bun.lock','experiments/public-movielens/native-baseline.ts','experiments/public-movielens/generated-witness.ts','experiments/public-movielens/graph-live.ts','experiments/public-movielens/graph-native.ts','experiments/composed/package.json','experiments/composed/bun.lock',...readdirSync('experiments/composed/movielens').map(p=>`experiments/composed/movielens/${p}`),...readdirSync('src',{recursive:true}).filter(p=>typeof p==='string'&&p.endsWith('.ts')).map(p=>`src/${p}`)];
report.sourceHashes=Object.fromEntries(sources.map(p=>[p,hash(readFileSync(p))]));
let env: Awaited<ReturnType<typeof startEnvironment>> | undefined;
try {
 for (const [name,expected] of Object.entries(provenance.outputHashes)) assert.equal(hash(read(name)),expected,name);
 assert.equal(hash(readFileSync(archiveArg)),provenance.archiveSha256);
 const oracle=spawnSync('python3',['experiments/public-movielens/oracle.py',archiveArg],{encoding:'utf8',maxBuffer:16*1024*1024});
 assert.equal(oracle.status,0,oracle.stderr); const specifications=JSON.parse(oracle.stdout);
 const rows=(name:string):any[]=>read(name+'.jsonl').toString().trim().split('\n').map(line=>JSON.parse(line));
 const users=rows('users'), movies=rows('movies'), ratings=rows('ratings'), genres=rows('genres'), edges=rows('movie-genres');
 const parsed=normalizeSchema(parseSchema(readFileSync('experiments/public-movielens/schema.umap','utf8')));if(!parsed.ok)throw new Error(JSON.stringify(parsed.diagnostics));
 env=await startEnvironment(); report.environment=env.report;
 const {sql,mongo,graph,cypher}=env;
 await sql.unsafe('CREATE TABLE ml_users (id INT PRIMARY KEY)');
 for(const user of users)await sql.unsafe('INSERT INTO ml_users (id) VALUES (?)',[user.id]);
 const collection=mongo.db('fixture').collection<any>('ml_ratings');
 await collection.createIndex({userId:1}); await collection.createIndex({movieId:1});
 for(let i=0;i<ratings.length;i+=2000)await collection.insertMany(ratings.slice(i,i+2000).map(({id,...r})=>({_id:id,...r})));
 await cypher('CREATE CONSTRAINT ml_movie_id IF NOT EXISTS FOR (m:MlMovie) REQUIRE m.id IS UNIQUE');
 await cypher('CREATE CONSTRAINT ml_genre_id IF NOT EXISTS FOR (g:MlGenre) REQUIRE g.id IS UNIQUE');
 await cypher('UNWIND $rows AS row CREATE (m:MlMovie) SET m = row',{rows:movies.map(m=>({...m,id:neo4j.int(m.id)}))});
 await cypher('UNWIND $rows AS row CREATE (g:MlGenre) SET g = row',{rows:genres.map(g=>({...g,id:neo4j.int(g.id)}))});
 await cypher('UNWIND $rows AS row MATCH (m:MlMovie {id:row.movieId}), (g:MlGenre {id:row.genreId}) CREATE (m)-[:HAS_GENRE]->(g)',{rows:edges.map(e=>({movieId:neo4j.int(e.movieId),genreId:neo4j.int(e.genreId)}))});
 // Full native roundtrip checks, before evaluating query results.
 deepStrictEqual(Array.from(await sql.unsafe('SELECT id FROM ml_users ORDER BY id')),users.toSorted((a,b)=>a.id-b.id));
 const nativeRatings=(await collection.find({}).toArray()).map(({_id,...r})=>({id:_id,...r}));
 const sortId=(rs:any[])=>rs.toSorted((a,b)=>String(a.id).localeCompare(String(b.id)));
 deepStrictEqual(sortId(nativeRatings),sortId(ratings));
 const nativeMovies=(await cypher('MATCH (m:MlMovie) RETURN m.id AS id,m.title AS title,m.releaseDate AS releaseDate')).map(r=>({...r,id:(r.id as Integer).toNumber()}));
 deepStrictEqual(sortId(nativeMovies),sortId(movies));
 const nativeGenres=(await cypher('MATCH (g:MlGenre) RETURN g.id AS id,g.name AS name')).map(r=>({...r,id:(r.id as Integer).toNumber()}));
 deepStrictEqual(sortId(nativeGenres),sortId(genres));
 const nativeEdges=(await cypher('MATCH (m:MlMovie)-[:HAS_GENRE]->(g:MlGenre) RETURN m.id AS movieId,g.id AS genreId')).map(r=>({movieId:(r.movieId as Integer).toNumber(),genreId:(r.genreId as Integer).toNumber()}));
 const sortEdges=(rs:any[])=>rs.toSorted((a,b)=>a.movieId-b.movieId||a.genreId-b.genreId);deepStrictEqual(sortEdges(nativeEdges),sortEdges(edges));
 report.ingest={status:'passed',counts:provenance.counts,fullNativeRoundtrip:true};
 const connectors=createConnectorRegistryFromSchema(parsed.schema,{sql:{sql:{client:sql}},mongodb:{mongo:{client:mongo,databaseName:'fixture'}},neo4j:{graph:{driver:graph,database:'neo4j'}}});
 report.generatedWitness=await generatedWitness(output,parsed.schema,connectors,specifications);
 if(graphOnly)report.graphWitness=await graphLive(archiveArg,env,parsed.schema,connectors);
 report.mode=graphOnly?'graph-only':witnessOnly?'generated-witness-only':'comparison-with-generated-witness';
 if(witnessOnly||graphOnly){report.scope=graphOnly?'Full ingest, generated witnesses and graph comparison; no timing':'Full ingest plus three generated compile/live witnesses; no timing';report.warmups=0;report.rounds=0;}
 const samples:unknown[]=[];report.samples=samples;
 const summaries:unknown[]=[];report.summaries=summaries;
 function nativeReads(log:Array<{source:string;rows:number}>):Reads{return {
  users:async(spec:Specification)=>{
   const query=spec.userId?'SELECT id FROM ml_users WHERE id = ? ORDER BY id':spec.titleFilter?'SELECT id FROM ml_users ORDER BY id':'SELECT id FROM ml_users ORDER BY id LIMIT ? OFFSET ?';
   const rows=Array.from(await sql.unsafe(query,spec.userId?[spec.userId]:spec.titleFilter?[]:[spec.take??10,spec.skip??0]));log.push({source:'mysql',rows:rows.length});return rows;
  },
  ratings:async(ids,score)=>{const rows=await collection.find({userId:{$in:ids},...(score!==undefined?{score}:{})},{projection:{_id:0,userId:1,movieId:1,score:1}}).sort({movieId:1}).toArray();log.push({source:'mongodb',rows:rows.length});return rows;},
  movies:async(ids,title)=>{const rows=await cypher(`MATCH (m:MlMovie) WHERE m.id IN $ids${title!==undefined?' AND m.title = $title':''} RETURN m.id AS id,m.title AS title,m.releaseDate AS releaseDate`,{ids:ids.map(id=>neo4j.int(id)),...(title!==undefined?{title}:{})});log.push({source:'neo4j',rows:rows.length});return rows;},
 };}
 for(const spec of (witnessOnly||graphOnly)?[]:specifications){
  const args:QueryArgs=spec.titleFilter?{where:{ratings:{score:spec.scoreFilter,movie:{title:spec.titleFilter}}},orderBy:{id:'asc'},skip:spec.skip,take:spec.take,select:{id:true}}:{...(spec.userId?{where:{id:spec.userId}}:{skip:spec.skip,take:spec.take}),orderBy:{id:'asc'},select:{id:true,ratings:{orderBy:{movieId:'asc'},select:{score:true,movie:{select:{title:spec.title,releaseDate:true}}}}}};
  const actual=await executeQueryWithTrace(parsed.schema,connectors,{modelName:'MlUser',action:'findMany',args});
  deepStrictEqual(actual.result,spec.expected);
  const fetches=actual.trace.events.filter(e=>e.kind==='fetch');
  deepStrictEqual([...new Set(fetches.filter(e=>e.executed).map(e=>e.source.provider))].sort(),['mongodb','mysql','neo4j']);
  const {expected,...parameters}=spec;
  cases.push({name:spec.name,passed:true,parameters,query:args,resultRows:expected.length,expectedHash:hash(JSON.stringify(expected)),actualHash:hash(JSON.stringify(actual.result)),fetches:fetches.map(({join,...event})=>({...event,...(join?{join:{field:join.field,operator:join.operator,valueCount:join.values.length}}:{})}))});
  const baselineFetches:Record<string,unknown>={};
  for(const [name,run] of [['b1-checked',movieLensNative],['b2-graphql',movieLensGraphQL]] as const){
   const log:Array<{source:string;rows:number}>=[];const result=await run(nativeReads(log),spec);deepStrictEqual(result,expected);baselineFetches[name]=log;
  }
  Object.assign(cases.at(-1) as object,{baselineFetches,variants:['umap','b1-checked','b2-graphql']});
  const variants:Array<{name:string;run:()=>Promise<unknown>}>=[{name:'umap',run:()=>executeQuery(parsed.schema,connectors,{modelName:'MlUser',action:'findMany',args})},{name:'b1-checked',run:()=>movieLensNative(nativeReads([]),spec)},{name:'b2-graphql',run:()=>movieLensGraphQL(nativeReads([]),spec)}];
  const times:Record<string,number[]>={};
  for(let round=-3;round<9;round++)for(let position=0;position<3;position++){
   const variant=variants[(round+3+position)%3]!;const start=performance.now();const result=await variant.run();const ms=performance.now()-start;
   deepStrictEqual(result,expected);
   if(round>=0){samples.push({case:spec.name,variant:variant.name,round,position,ms});(times[variant.name]??=[]).push(ms);}
  }
  for(const [variant,values] of Object.entries(times)){values.sort((a,b)=>a-b);summaries.push({case:spec.name,variant,n:values.length,medianMs:values[4],q1Ms:values[2],q3Ms:values[6]});}
  console.log('PASS '+spec.name+' (UMap, B1, B2-G)');
 }
 report.status='passed';
}catch(error){report.status='failed';report.error=String(error);process.exitCode=1;console.error(error);}
finally{if(env)await env.close();report.finishedAt=new Date().toISOString();writeFileSync(resolve(output,'report.json'),JSON.stringify(report,null,2));}
