import {test,expect} from 'bun:test';
import {movieLensNative} from '../experiments/public-movielens/native-baseline.ts';
import type {Reads} from '../experiments/public-movielens/native-baseline.ts';
import {movieLensGraphQL} from '../experiments/composed/movielens/baseline.ts';
const original={users:[{id:1}],ratings:[{userId:1,movieId:2,score:5}],movies:[{id:2,title:'Example',releaseDate:null}]};
for(const [name,run] of [['B1',movieLensNative],['B2-G',movieLensGraphQL]] as const){
 const reads=(data:typeof original):Reads=>({users:async()=>data.users,ratings:async()=>data.ratings,movies:async()=>data.movies});
 test(`${name} exact title absence and null`,async()=>{
  const expected=[{id:1,ratings:[{score:5,movie:{releaseDate:null}}]}];
  expect(await run(reads(original),{name:'control',title:false})).toEqual(expected);
 });
 for(const fault of ['bad-hidden-key','bad-score','duplicate-singular','missing-singular'] as const)test(`${name} rejects ${fault}`,async()=>{
  const data:any=structuredClone(original);
  if(fault==='bad-hidden-key')data.ratings[0].movieId=2.5;
  if(fault==='bad-score')data.ratings[0].score='bad';
  if(fault==='duplicate-singular')data.movies.push({...data.movies[0]});
  if(fault==='missing-singular')data.movies=[];
  await expect(run(reads(data),{name:fault,title:true})).rejects.toThrow();
 });
 test(`${name} typed semantic corruption is outside contract detection`,async()=>{
  const data=structuredClone(original);data.ratings[0]!.score=4;
  const result=await run(reads(data),{name:'semantic',title:true});
  expect(result).not.toEqual(await run(reads(original),{name:'control',title:true}));
 });
}
