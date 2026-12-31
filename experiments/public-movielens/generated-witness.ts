import {writeFileSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {deepStrictEqual,ok} from 'node:assert';
import {generateClientArtifacts,writeGeneratedClient,createUMapRuntime} from '../../src/index.ts';
import type {NormalizedSchemaGraph,ConnectorRegistry} from '../../src/index.ts';
export async function generatedWitness(output:string,schema:NormalizedSchemaGraph,connectors:ConnectorRegistry,specifications:any[]){
 writeGeneratedClient(resolve(output,'generated'),generateClientArtifacts(schema));
 const source=`import type {GeneratedUMapClient} from './generated/index.ts';
type Eq<A,B>=(<T>()=>T extends A?1:2) extends (<T>()=>T extends B?1:2)?true:false;
type Assert<T extends true>=T;
export async function history(c:GeneratedUMapClient,id:number,flag:boolean){
 const rows=await c.mlUser.findMany({where:{id},orderBy:{id:'asc'},select:{id:true,ratings:{orderBy:{movieId:'asc'},select:{score:true,movie:{select:{title:flag,releaseDate:true}}}}}});
 type Check=Assert<Eq<typeof rows,Array<{id:number;ratings:Array<{score:number;movie:{title?:string;releaseDate:string|null}}> }>>>;
 if(false){
 // @ts-expect-error hidden order/join key not public
 rows[0]!.ratings[0]!.movieId;
 // @ts-expect-error hidden movie business key not public
 rows[0]!.ratings[0]!.movie.id;
 // @ts-expect-error dynamic title presence not guaranteed
 const title:string=rows[0]!.ratings[0]!.movie.title;
 // @ts-expect-error nullable release date not always a string
 const date:string=rows[0]!.ratings[0]!.movie.releaseDate;
 }
 return rows;
}
export async function filtered(c:GeneratedUMapClient){
 const rows=await c.mlUser.findMany({where:{ratings:{score:5,movie:{title:'Toy Story (1995)'}}},orderBy:{id:'asc'},skip:1,take:10,select:{id:true}});
 type Check=Assert<Eq<typeof rows,Array<{id:number}>>>;
 if(false){
 // @ts-expect-error filter-only relation not public
 rows[0]!.ratings;
 }
 return rows;
}`;
 writeFileSync(resolve(output,'witness.ts'),source);
 writeFileSync(resolve(output,'tsconfig.json'),JSON.stringify({compilerOptions:{target:'ESNext',module:'ESNext',moduleResolution:'Bundler',strict:true,exactOptionalPropertyTypes:true,noEmit:true,skipLibCheck:true,allowImportingTsExtensions:true},include:['witness.ts']},null,2));
 const compiler=spawnSync('bunx',['--package','typescript@7.0.2','tsc','--project',resolve(output,'tsconfig.json')],{encoding:'utf8'});
 writeFileSync(resolve(output,'typecheck.log'),compiler.stdout+compiler.stderr);
 if(compiler.status!==0)throw new Error(compiler.stdout+compiler.stderr);
 const {GeneratedUMapClient}=await import(resolve(output,'generated/index.ts'));
 const witness=await import(resolve(output,'witness.ts'));
 const client=new GeneratedUMapClient(createUMapRuntime({schema,connectors}));
 const results=[];
 for(const flag of [false,true]){
  const spec=specifications.find(s=>s.name===`null-presence-${flag}`);ok(spec);
  const actual=await witness.history(client,spec.userId,flag);deepStrictEqual(actual,spec.expected);
  ok(actual.some((u:any)=>u.ratings.some((r:any)=>r.movie.releaseDate===null)),'Must observe natural null');
  for(const u of actual)for(const r of u.ratings){deepStrictEqual(Object.hasOwn(r.movie,'title'),flag);ok(!Object.hasOwn(r,'movieId'));ok(!Object.hasOwn(r.movie,'id'));}
  results.push({name:`generated-title-${flag}`,passed:true,resultRows:actual.length,oracleHash:createHash('sha256').update(JSON.stringify(spec.expected)).digest('hex')});
 }
 const spec=specifications.find(s=>s.name==='relation-filtered-page');ok(spec);
 const actual=await witness.filtered(client);deepStrictEqual(actual,spec.expected);
 results.push({name:'generated-filtered-page',passed:true,resultRows:actual.length,oracleHash:createHash('sha256').update(JSON.stringify(spec.expected)).digest('hex')});
 return {compiler:'TypeScript 7.0.2',typecheck:'passed',exactTypeAssertions:2,negativeTypeAssertions:5,cases:results,witnessSha256:createHash('sha256').update(readFileSync(resolve(output,'witness.ts'))).digest('hex'),scope:'Three compiled/live witnesses; bounded evidence, not universal correspondence'};
}
