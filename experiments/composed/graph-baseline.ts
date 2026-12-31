import {buildSchema,execute,parse,validate} from "graphql";
import {z} from "zod";
export const graphSDL=`type Detail { text: String! }
type Recommendation { id: String! title: String! detail: Detail }
type User { id: Int! email: String! recommendations: [Recommendation!]! }
type Query { users: [User!]! }`;
export const graphOperation=`query GraphOverview { users { id email recommendations { id title detail { text } } } }`;
const user=z.object({id:z.number().int(),email:z.string()});
const recommendation=z.object({id:z.string(),title:z.string(),detail:z.object({text:z.string()}).nullable()});
export const graphOutput=z.array(user.extend({recommendations:z.array(recommendation)}));
export type GraphOutput=z.infer<typeof graphOutput>;
// Concrete SDL/resolver/output-contract edit sites for the rename experiment.
export async function executeGraphComposition(load:()=>Promise<GraphOutput>,mode:"before"|"partial"|"after"="before"){
 const schema=buildSchema(mode==="before"?graphSDL:graphSDL.replace("title:","headline:"));
 const document=parse(mode==="before"?graphOperation:graphOperation.replace("id title","id headline"));
 const errors=validate(schema,document);if(errors.length)throw new Error(errors.map(e=>e.message).join(";"));
 const result=await execute({schema,document,rootValue:{users:async()=>{
  const rows=graphOutput.parse(await load());
  return mode==="after"?rows.map(u=>({...u,recommendations:u.recommendations.map(({title,...r})=>({...r,headline:title}))})):rows;
 }}});
 if(result.errors?.length)throw new Error(result.errors.map(e=>e.message).join(";"));
 const output=mode==="before"?graphOutput:z.array(user.extend({recommendations:z.array(recommendation.omit({title:true}).extend({headline:z.string()}))}));
 return z.object({users:output}).parse(result.data).users;
}
export function staleGraphOperationRejected(){
 return validate(buildSchema(graphSDL.replace("title:","headline:")),parse(graphOperation)).map(e=>e.message);
}
