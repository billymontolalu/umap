// Checked handwritten composition; no UMap or GraphQL imports.
export interface Specification { name:string; userId?:number; skip?:number; take?:number; title?:boolean; titleFilter?:string; scoreFilter?:number }
export interface Reads {
 users(spec:Specification):Promise<unknown[]>;
 ratings(ids:number[],score?:number):Promise<unknown[]>;
 movies(ids:number[],title?:string):Promise<unknown[]>;
}
export function integer(value:unknown):number {
 const n=typeof value==='object'&&value!==null?Number(String(value)):value;
 if(typeof n!=='number'||!Number.isSafeInteger(n))throw new Error('B1 invalid integer');return n;
}
const object=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('B1 invalid row');return v as Record<string,unknown>};
export async function movieLensNative(reads:Reads,spec:Specification){
 const users=(await reads.users(spec)).map(v=>({id:integer(object(v).id)}));
 if(new Set(users.map(u=>u.id)).size!==users.length)throw new Error('B1 duplicate user');
 const ratings=(await reads.ratings(users.map(u=>u.id),spec.scoreFilter)).map(v=>{const r=object(v);return {userId:integer(r.userId),movieId:integer(r.movieId),score:integer(r.score)}});
 const movies=new Map<number,{title:string;releaseDate:string|null}>();
 for(const value of await reads.movies([...new Set(ratings.map(r=>r.movieId))],spec.titleFilter)){
  const r=object(value),id=integer(r.id);
  if(typeof r.title!=='string'||!(r.releaseDate==null||typeof r.releaseDate==='string'))throw new Error('B1 invalid movie');
  if(movies.has(id))throw new Error('B1 duplicate movie');movies.set(id,{title:r.title,releaseDate:r.releaseDate??null});
 }
 if(spec.titleFilter)return users.filter(u=>ratings.some(r=>r.userId===u.id&&movies.has(r.movieId))).slice(spec.skip??0,(spec.skip??0)+(spec.take??users.length));
 return users.map(u=>({id:u.id,ratings:ratings.filter(r=>r.userId===u.id).sort((a,b)=>a.movieId-b.movieId).map(r=>{
  const m=movies.get(r.movieId);if(!m)throw new Error('B1 required movie missing');
  return {score:r.score,movie:{...(spec.title?{title:m.title}:{}),releaseDate:m.releaseDate}};
 })}));
}
