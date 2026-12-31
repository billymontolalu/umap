import {codegen} from "@graphql-codegen/core";
import * as ts from "@graphql-codegen/typescript";
import * as operations from "@graphql-codegen/typescript-operations";
import {parse} from "graphql";
import {writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {graphSDL,graphOperation} from "./graph-baseline.ts";
const output=process.argv[2];if(!output)throw new Error("Pass graph-path report directory");
for(const version of ["before","after"]){
 const sdl=version==="before"?graphSDL:graphSDL.replace("title:","headline:");
 const document=version==="before"?graphOperation:graphOperation.replace("id title","id headline");
 const text=await codegen({filename:`b2-${version}.ts`,schema:parse(sdl),documents:[{location:"graph.graphql",document:parse(document)}],config:{avoidOptionals:true,skipTypename:true,useTypeImports:true},plugins:[{typescript:{}},{operations:{}}],pluginMap:{typescript:ts,operations}});
 writeFileSync(resolve(output,`b2-${version}.ts`),text);writeFileSync(resolve(output,`b2-${version}.graphql`),sdl+'\n'+document+'\n');
}
writeFileSync(resolve(output,"migration-witness.ts"),`import type {GeneratedUMapClient} from "./generated-after/index.ts";
import type {GraphOverviewQuery as Before} from "./b2-before.ts";
import type {GraphOverviewQuery as After} from "./b2-after.ts";
export async function umapWitness(client:GeneratedUMapClient){
 const rows=await client.user.findMany({select:{recommendations:{select:{headline:true}}}});
 const headline:string=rows[0]!.recommendations[0]!.headline;
 // @ts-expect-error old field absent from selected output
 rows[0]!.recommendations[0]!.title;
 // @ts-expect-error old field invalid after schema rename
 await client.recommendation.findMany({select:{title:true}});
 // @ts-expect-error read-only path model has no write delegate
 await client.recommendation.create({data:{}});
 // @ts-expect-error read-only path model has no aggregate delegate
 await client.recommendation.singleSource.count();
 return headline;
}
export function b2Witness(before:Before,after:After){
 const oldTitle:string=before.users[0]!.recommendations[0]!.title;
 const headline:string=after.users[0]!.recommendations[0]!.headline;
 // @ts-expect-error old field absent after regeneration
 after.users[0]!.recommendations[0]!.title;
 // @ts-expect-error new field absent in old generated type
 before.users[0]!.recommendations[0]!.headline;
 return {oldTitle,headline};
}
`);
writeFileSync(resolve(output,"tsconfig.json"),JSON.stringify({compilerOptions:{target:"ESNext",module:"ESNext",moduleResolution:"Bundler",strict:true,noEmit:true,skipLibCheck:true,allowImportingTsExtensions:true},include:["migration-witness.ts"]},null,2));
