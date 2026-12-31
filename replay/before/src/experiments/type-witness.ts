import type { QueryAction, QueryArgs } from "../planner/query-plan.ts";
import type { ReferenceShape } from "./reference-shape.ts";
import { renderReferenceShapeTypeScript } from "./reference-shape.ts";

export interface ReferenceTypeWitnessInput {
  generatedModuleImportPath: string;
  modelName: string;
  action: QueryAction;
  args?: QueryArgs | undefined;
  expectedShape: ReferenceShape;
  generatedClientTypeName?: string | undefined;
  delegatePropertyName?: string | undefined;
}

export function renderReferenceTypeWitnessSource(
  input: ReferenceTypeWitnessInput,
): string {
  const clientTypeName = input.generatedClientTypeName ?? "GeneratedUMapClient";
  const delegatePropertyName =
    input.delegatePropertyName ?? lowerFirst(input.modelName);
  const argsLiteral =
    input.args === undefined ? "" : JSON.stringify(input.args, null, 2);
  const callExpression =
    input.args === undefined
      ? `client.${delegatePropertyName}.${input.action}()`
      : `client.${delegatePropertyName}.${input.action}(${argsLiteral})`;
  const expectedType = renderReferenceShapeTypeScript(input.expectedShape);

  return [
    `import type { ${clientTypeName} } from "${input.generatedModuleImportPath}";`,
    "",
    `declare const client: ${clientTypeName};`,
    "",
    `const result = ${callExpression};`,
    "",
    "type Actual = Awaited<typeof result>;",
    `type Expected = ${expectedType};`,
    "",
    "declare const actualValue: Actual;",
    "declare const expectedValue: Expected;",
    "",
    "const actualToExpected: Expected = actualValue;",
    "const expectedToActual: Actual = expectedValue;",
    "",
    "void actualToExpected;",
    "void expectedToActual;",
    "",
    "export {};",
    "",
  ].join("\n");
}

function lowerFirst(value: string): string {
  if (value.length === 0) {
    return value;
  }

  return value[0]!.toLowerCase() + value.slice(1);
}
