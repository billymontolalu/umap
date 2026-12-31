import {test,expect} from "bun:test";
import {evaluateFault,faultCases} from "../experiments/comparison/fault-corpus.ts";
for(const c of faultCases) test(`shared boundary corpus: ${c.id}`,async()=>{
 const result=await evaluateFault(c);
 for(const o of result.outcomes) expect({variant:o.variant,outcome:o.outcome}).toEqual({variant:o.variant,outcome:o.required});
});
