export interface Span {
  start: number;
  end: number;
  line: number;
  column: number;
}

export interface SchemaAst {
  kind: "schema";
  blocks: BlockNode[];
  span: Span;
}

export type BlockNode =
  | GeneratorBlockNode
  | DatasourceBlockNode
  | EnumBlockNode
  | TypeBlockNode
  | ModelBlockNode;

export interface GeneratorBlockNode {
  kind: "generator";
  name: string;
  entries: AssignmentNode[];
  span: Span;
}

export interface DatasourceBlockNode {
  kind: "datasource";
  name: string;
  entries: AssignmentNode[];
  span: Span;
}

export interface EnumBlockNode {
  kind: "enum";
  name: string;
  members: EnumMemberNode[];
  span: Span;
}

export interface EnumMemberNode {
  kind: "enum_member";
  name: string;
  attributes: AttributeNode[];
  span: Span;
}

export interface TypeBlockNode {
  kind: "type";
  name: string;
  fields: FieldNode[];
  span: Span;
}

export interface ModelBlockNode {
  kind: "model";
  name: string;
  items: ModelItemNode[];
  span: Span;
}

export type ModelItemNode = FieldNode | ModelAttributeNode;

export interface FieldNode {
  kind: "field";
  name: string;
  fieldType: FieldTypeNode;
  attributes: AttributeNode[];
  span: Span;
}

export interface ModelAttributeNode {
  kind: "model_attribute";
  name: string;
  args: ArgumentNode[];
  span: Span;
}

export interface FieldTypeNode {
  kind: "field_type";
  name: string;
  arity: "required" | "optional" | "list";
  span: Span;
}

export interface AssignmentNode {
  kind: "assignment";
  name: string;
  value: ExpressionNode;
  span: Span;
}

export interface AttributeNode {
  kind: "attribute";
  name: string;
  args: ArgumentNode[];
  span: Span;
}

export type ArgumentNode = NamedArgumentNode | PositionalArgumentNode;

export interface NamedArgumentNode {
  kind: "named_argument";
  name: string;
  value: ExpressionNode;
  span: Span;
}

export interface PositionalArgumentNode {
  kind: "argument";
  value: ExpressionNode;
  span: Span;
}

export type ExpressionNode =
  | StringExpressionNode
  | NumberExpressionNode
  | BooleanExpressionNode
  | IdentifierExpressionNode
  | FunctionCallExpressionNode
  | ArrayExpressionNode;

export interface StringExpressionNode {
  kind: "string";
  value: string;
  span: Span;
}

export interface NumberExpressionNode {
  kind: "number";
  value: number;
  raw: string;
  span: Span;
}

export interface BooleanExpressionNode {
  kind: "boolean";
  value: boolean;
  span: Span;
}

export interface IdentifierExpressionNode {
  kind: "identifier";
  value: string;
  span: Span;
}

export interface FunctionCallExpressionNode {
  kind: "function_call";
  callee: string;
  args: ArgumentNode[];
  span: Span;
}

export interface ArrayExpressionNode {
  kind: "array";
  items: ExpressionNode[];
  span: Span;
}
