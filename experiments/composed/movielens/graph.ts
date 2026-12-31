import {readFileSync} from 'node:fs';
import {buildSchema,execute,GraphQLScalarType,validate} from 'graphql';
import {z} from 'zod';
import {GenreHistoryDocument} from './generated.ts';
import type {GenreHistoryQuery} from './generated.ts';
import type {GraphRows} from '../../public-movielens/graph-native.ts';
const integer=z.preprocess(v=>typeof v==='object'&&v!==null?Number(String(v)):v,z.number().refine(Number.isSafeInteger));
const schema=buildSchema(readFileSync(new URL('./schema.graphql',import.meta.url),'utf8'));
const scalar=schema.getType('SafeInt');if(!(scalar instanceof GraphQLScalarType))throw new Error('Missing scalar');scalar.serialize=v=>integer.parse(v);
const errors=validate(schema,GenreHistoryDocument);if(errors.length)throw new Error(String(errors));
const output:z.ZodType<GenreHistoryQuery>=z.object({genreHistory:z.array(z.object({id:z.number().int(),ratings:z.array(z.object({score:z.number().int(),movie:z.object({genres:z.array(z.object({name:z.string()}))})}))}))});
export async function graphqlGenre(load:()=>Promise<GraphRows>){
 const result=await execute({schema,document:GenreHistoryDocument,rootValue:{genreHistory:async()=>{
  const raw=await load();
  const users=z.array(z.object({id:integer})).parse(raw.users);
  const ratings=z.array(z.object({userId:integer,movieId:integer,score:integer})).parse(raw.ratings);
  const movies=z.array(z.object({id:integer})).parse(raw.movies);const ids=new Set(movies.map(m=>m.id));if(ids.size!==movies.length)throw new Error('Duplicate movie');
  const genres=z.array(z.object({movieId:integer,genreId:integer,name:z.string()})).parse(raw.genres);
  const buckets=new Map<number,typeof genres>();for(const g of genres){const bucket=buckets.get(g.movieId)??[];bucket.push(g);buckets.set(g.movieId,bucket);}
  return users.map(u=>({id:u.id,ratings:ratings.filter(r=>r.userId===u.id).sort((a,b)=>a.movieId-b.movieId).map(r=>{
   if(!ids.has(r.movieId))throw new Error('Missing movie');return {score:r.score,movie:{genres:(buckets.get(r.movieId)??[]).toSorted((a,b)=>a.genreId-b.genreId).map(g=>({name:g.name}))}};
  })}));
 }}});
 if(result.errors?.length)throw new Error(String(result.errors));return output.parse(result.data).genreHistory;
}
