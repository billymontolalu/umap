import {readFileSync} from 'node:fs';
import {buildSchema,execute,validate,GraphQLScalarType} from 'graphql';
import {z} from 'zod';
import type {Reads,Specification} from '../../public-movielens/native-baseline.ts';
import {HistoryDocument,FilteredDocument} from './generated.ts';
import type {HistoryQuery,FilteredQuery} from './generated.ts';
const safeInt=z.number().refine(Number.isSafeInteger);
const rawInt=z.preprocess(v=>typeof v==='object'&&v!==null?Number(String(v)):v,safeInt);
const user=z.object({id:rawInt});
const rating=z.object({userId:rawInt,movieId:rawInt,score:rawInt});
const movie=z.object({id:rawInt,title:z.string(),releaseDate:z.string().nullish().transform(v=>v??null)});
const historyOutput:z.ZodType<HistoryQuery>=z.object({history:z.array(z.object({id:safeInt,ratings:z.array(z.object({score:safeInt,movie:z.object({title:z.string().optional(),releaseDate:z.string().nullable()}).transform(m=>({... (m.title===undefined?{}:{title:m.title}),releaseDate:m.releaseDate}))}))}))});
const filteredOutput:z.ZodType<FilteredQuery>=z.object({filtered:z.array(z.object({id:safeInt}))});
const schema=buildSchema(readFileSync(new URL('./schema.graphql',import.meta.url),'utf8'));
const scalar=schema.getType('SafeInt');if(!(scalar instanceof GraphQLScalarType))throw new Error('Missing SafeInt');scalar.serialize=v=>safeInt.parse(v);
for(const document of [HistoryDocument,FilteredDocument]){const errors=validate(schema,document);if(errors.length)throw new Error(errors.map(e=>e.message).join('; '));}
// Independent resolver assembly: does not invoke B1 or UMap helpers.
async function assemble(reads:Reads,spec:Specification){
 const users=z.array(user).parse(await reads.users(spec));
 if(new Set(users.map(u=>u.id)).size!==users.length)throw new Error('B2 duplicate user');
 const ratings=z.array(rating).parse(await reads.ratings(users.map(u=>u.id),spec.scoreFilter));
 const movies=z.array(movie).parse(await reads.movies([...new Set(ratings.map(r=>r.movieId))],spec.titleFilter));
 const lookup=new Map<number,z.infer<typeof movie>>();
 for(const m of movies){if(lookup.has(m.id))throw new Error('B2 duplicate movie');lookup.set(m.id,m);}
 const buckets=new Map<number,typeof ratings>();
 for(const r of ratings){const bucket=buckets.get(r.userId)??[];bucket.push(r);buckets.set(r.userId,bucket);}
 if(spec.titleFilter)return users.filter(u=>(buckets.get(u.id)??[]).some(r=>lookup.has(r.movieId))).slice(spec.skip??0,(spec.skip??0)+(spec.take??users.length));
 return users.map(u=>({id:u.id,ratings:(buckets.get(u.id)??[]).sort((a,b)=>a.movieId-b.movieId).map(r=>{
  const m=lookup.get(r.movieId);if(!m)throw new Error('B2 required movie missing');return {score:r.score,movie:m};
 })}));
}
export async function movieLensGraphQL(reads:Reads,spec:Specification){
 const result=await execute({schema,document:spec.titleFilter?FilteredDocument:HistoryDocument,variableValues:{title:spec.title??false},rootValue:{history:()=>assemble(reads,spec),filtered:()=>assemble(reads,spec)}});
 if(result.errors?.length)throw new Error(result.errors.map(e=>e.message).join('; '));
 return spec.titleFilter?filteredOutput.parse(result.data).filtered:historyOutput.parse(result.data).history;
}
