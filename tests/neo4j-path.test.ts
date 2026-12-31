import {test,expect} from "bun:test";
import {readFileSync} from "node:fs";
import {parseSchema,normalizeSchema,buildNeo4jReadQuery,buildNeo4jAggregateQuery,Neo4jConnector} from "../src/index.ts";
import type {RootConnectorReadPlan} from "../src/index.ts";
const source=readFileSync("experiments/graph-path/schema.umap","utf8");
const parsed=normalizeSchema(parseSchema(source));if(!parsed.ok)throw new Error(JSON.stringify(parsed.diagnostics));
const schema=parsed.schema;
const plan:RootConnectorReadPlan={kind:"root",stepId:"read",modelName:"Recommendation",source:schema.models.Recommendation!.source,action:"findMany",projection:["title"],where:{userId:1},orderBy:{id:"asc"},take:1};
test("path renders fixed edges with endpoint dedup before projection and pagination",()=>{
 const rendered=buildNeo4jReadQuery(schema,"graph",plan);
 expect(rendered.text).toContain('MATCH (origin:`WitnessPerson`)-[:`FOLLOWS`]->()-[:`LIKES`]->(node:`WitnessItem`)');
 expect(rendered.text).toContain('WHERE origin.`userId` = $p1 WITH DISTINCT origin, node RETURN');
 expect(rendered.text).not.toContain("RETURN DISTINCT");
 expect(rendered.text).toContain('origin.`userId` AS `userId`');
 expect(rendered.text).toContain('node.`id` AS `id`');
});
for(const [label,changed] of [
 ["wildcard",source.replace('FOLLOWS/LIKES','FOLLOWS*1..3')],
 ["too long",source.replace('FOLLOWS/LIKES','A/B/C/D/E')],
 ["missing bind",source.replace('bind: "userId", ','')],
 ["optional bind",source.replace('userId Int','userId Int?')],
 ["same bind and target",source.replace('target: "id"','target: "userId"')],
 ["bad identity",source.replace('pathId String @id','pathId Int @id')],
 ["path options on node",source.replace('kind: "path"','kind: "node"')],
] as const)test(`invalid path schema rejects: ${label}`,()=>{expect(normalizeSchema(parseSchema(changed)).ok).toBe(false)});
test("path identity uses business keys, not internal node IDs",()=>{
 const text=buildNeo4jReadQuery(schema,"graph",{...plan,projection:["pathId"]}).text;
 expect(text).toContain('size(toString(origin.`userId`))');expect(text).not.toContain('elementId');
});
test("aggregate and write reject before opening a session",async()=>{
 expect(()=>buildNeo4jAggregateQuery(schema,"graph",{kind:"root",stepId:"a",modelName:"Recommendation",source:plan.source,selection:{_count:{_all:true,fields:[]}}})).toThrow("reads only");
 let sessions=0;const connector=new Neo4jConnector({schema,datasourceName:"graph",driver:{session:()=>{sessions++;throw new Error("I/O")}}});
 await expect(connector.executeWrite({kind:"root",stepId:"w",modelName:"Recommendation",source:plan.source,action:"create",projection:[],data:{title:"x"}},{stepId:"w",path:[]})).rejects.toMatchObject({code:"neo4j_connector_path_read_only"});
 expect(sessions).toBe(0);
});
test("unselected endpoint keys are validated by native path connector",async()=>{
 const connector=new Neo4jConnector({schema,datasourceName:"graph",driver:{session:()=>({run:async()=>({records:[{toObject:()=>({title:"ok",userId:1,id:42})}]}),close:async()=>{}})}});
 await expect(connector.executeRead(plan,{stepId:"read",path:[]})).rejects.toThrow();
});
test("path business-key mapping applies consistently to origin filters and terminal fields",()=>{
 const mapped=normalizeSchema(parseSchema(source.replace('userId Int','userId Int @map("ownerKey")').replace(' id String\n',' id String @map("itemKey")\n')));
 if(!mapped.ok)throw new Error(JSON.stringify(mapped.diagnostics));
 const text=buildNeo4jReadQuery(mapped.schema,"graph",{...plan,source:mapped.schema.models.Recommendation!.source,projection:["pathId"]}).text;
 expect(text).toContain('origin.`ownerKey`');expect(text).toContain('node.`itemKey`');
});
test("read-only path delegate omits mutation and aggregate operations from generated API",async()=>{
 const {generateClientArtifacts}=await import("../src/index.ts");
 const client=generateClientArtifacts(schema).files.find(f=>f.relativePath==="client.ts")!.content;
 const declaration=client.split("export interface RecommendationDelegate {")[1]!.split("\n}")[0]!;
 expect(declaration).toContain("findMany");expect(declaration).not.toContain("create<");expect(declaration).not.toContain("singleSource");
 const normal=client.split("export interface UserDelegate {")[1]!.split("\n}")[0]!;
 expect(normal).toContain("create<");
});
