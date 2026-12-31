import {spawnSync} from 'node:child_process';
import {deepStrictEqual,strict as assert} from 'node:assert';
import {createHash} from 'node:crypto';
import neo4j from 'neo4j-driver';
import {executeQueryWithTrace} from '../../src/index.ts';
import type {NormalizedSchemaGraph,ConnectorRegistry} from '../../src/index.ts';
import type {startEnvironment} from '../comparison/environment.ts';
import {nativeGenre} from './graph-native.ts';
import {graphqlGenre} from '../composed/movielens/graph.ts';
export async function graphLive(archive:string,env:Awaited<ReturnType<typeof startEnvironment>>,schema:NormalizedSchemaGraph,connectors:ConnectorRegistry){
 const oracle=spawnSync('python3',['experiments/public-movielens/oracle.py',archive,'--graph'],{encoding:'utf8',maxBuffer:16*1024*1024});assert.equal(oracle.status,0,oracle.stderr);
 const specs=JSON.parse(oracle.stdout),cases=[];
 for(const duplicate of [false,true]){
  if(duplicate)await env.cypher('MATCH (m:MlMovie {id:1})-[:HAS_GENRE]->(g:MlGenre) WITH m,g LIMIT 1 CREATE (m)-[:HAS_GENRE]->(g)');
  for(const spec of specs){
   const load=async()=>{
    const users=Array.from(await env.sql.unsafe('SELECT id FROM ml_users ORDER BY id LIMIT ? OFFSET ?',[spec.take,spec.skip])) as Array<{id:number}>;
    const ratings=await env.mongo.db('fixture').collection('ml_ratings').find({userId:{$in:users.map(u=>u.id)}},{projection:{_id:0,userId:1,movieId:1,score:1}}).toArray();
    const ids=[...new Set(ratings.map(r=>r.movieId))].map(id=>neo4j.int(id));
    const movies=await env.cypher('MATCH (m:MlMovie) WHERE m.id IN $ids RETURN m.id AS id',{ids});
    const genres=await env.cypher('MATCH (m:MlMovie)-[:HAS_GENRE]->(g:MlGenre) WHERE m.id IN $ids RETURN DISTINCT m.id AS movieId,g.id AS genreId,g.name AS name',{ids});
    return {users,ratings,movies,genres};
   };
   const traced=await executeQueryWithTrace(schema,connectors,{modelName:'MlUser',action:'findMany',args:{orderBy:{id:'asc'},skip:spec.skip,take:spec.take,select:{id:true,ratings:{orderBy:{movieId:'asc'},select:{score:true,movie:{select:{genres:{orderBy:{genreId:'asc'},select:{name:true}}}}}}}}});
   deepStrictEqual(traced.result,spec.expected);deepStrictEqual(await nativeGenre(load),spec.expected);deepStrictEqual(await graphqlGenre(load),spec.expected);
   const fetches=traced.trace.events.filter(e=>e.kind==='fetch');assert(fetches.some(e=>e.source.kind==='path'&&e.executed));
   deepStrictEqual([...new Set(fetches.filter(e=>e.executed).map(e=>e.source.provider))].sort(),['mongodb','mysql','neo4j']);
   cases.push({name:spec.name,condition:duplicate?'duplicate-edge-injection':'original-public-data',passed:true,variants:['umap','b1-checked','b2-graphql'],oracleHash:createHash('sha256').update(JSON.stringify(spec.expected)).digest('hex'),fetches:fetches.map(e=>({model:e.modelName,kind:e.source.kind,rows:e.rowCount,projection:e.projection}))});
  }
 }
 const edgeCount=await env.cypher('MATCH ()-[r:HAS_GENRE]->() RETURN count(r) AS count');assert.equal(Number(String(edgeCount[0]!.count)),2894);
 return {scope:'Two public-data pages plus same pages after one labelled duplicate-edge injection; finite one-hop endpoint DISTINCT semantics; no latency claim',cases};
}
