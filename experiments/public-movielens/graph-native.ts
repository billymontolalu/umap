import {integer} from './native-baseline.ts';
export interface GraphRows {users:unknown[];ratings:unknown[];movies:unknown[];genres:unknown[]}
export async function nativeGenre(load:()=>Promise<GraphRows>){
 const raw=await load();
 const users=raw.users.map((u:any)=>({id:integer(u.id)}));
 const ratings=raw.ratings.map((r:any)=>({userId:integer(r.userId),movieId:integer(r.movieId),score:integer(r.score)}));
 const movies=new Set(raw.movies.map((m:any)=>integer(m.id)));if(movies.size!==raw.movies.length)throw new Error('Duplicate movie');
 const genres=raw.genres.map((g:any)=>{if(typeof g.name!=='string')throw new Error('Invalid genre');return {movieId:integer(g.movieId),genreId:integer(g.genreId),name:g.name}});
 return users.map(u=>({id:u.id,ratings:ratings.filter(r=>r.userId===u.id).sort((a,b)=>a.movieId-b.movieId).map(r=>{
  if(!movies.has(r.movieId))throw new Error('Missing movie');
  return {score:r.score,movie:{genres:genres.filter(g=>g.movieId===r.movieId).sort((a,b)=>a.genreId-b.genreId).map(g=>({name:g.name}))}};
 })}));
}
