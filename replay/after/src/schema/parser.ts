import type {
  ArgumentNode,
  ArrayExpressionNode,
  AssignmentNode,
  AttributeNode,
  BlockNode,
  DatasourceBlockNode,
  EnumBlockNode,
  EnumMemberNode,
  ExpressionNode,
  FieldNode,
  FieldTypeNode,
  GeneratorBlockNode,
  ModelAttributeNode,
  ModelBlockNode,
  PositionalArgumentNode,
  SchemaAst,
  Span,
  TypeBlockNode,
} from "./ast.ts";
import { LexerError, tokenize, type Token, type TokenKind } from "./lexer.ts";

export class ParserError extends Error {
  readonly span: Span;

  constructor(message: string, span: Span) {
    super(message);
    this.name = "ParserError";
    this.span = span;
  }
}

export function parseSchema(input: string): SchemaAst {
  const tokens = tokenize(input);
  const parser = new Parser(tokens);
  return parser.parseSchema();
}

class Parser {
  private readonly tokens: Token[];
  private index = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  parseSchema(): SchemaAst {
    const blocks: BlockNode[] = [];
    const start = this.current().span;

    while (!this.check("eof")) {
      blocks.push(this.parseBlock());
    }

    return {
      kind: "schema",
      blocks,
      span: {
        start: start.start,
        end: this.current().span.end,
        line: start.line,
        column: start.column,
      },
    };
  }

  private parseBlock(): BlockNode {
    const keyword = this.expectIdentifier();

    switch (keyword.value) {
      case "generator":
        return this.parseGeneratorBlock(keyword.span);
      case "datasource":
        return this.parseDatasourceBlock(keyword.span);
      case "enum":
        return this.parseEnumBlock(keyword.span);
      case "type":
        return this.parseTypeBlock(keyword.span);
      case "model":
        return this.parseModelBlock(keyword.span);
      default:
        throw new ParserError(
          `Unknown schema block "${keyword.value}"`,
          keyword.span,
        );
    }
  }

  private parseGeneratorBlock(start: Span): GeneratorBlockNode {
    const name = this.expectIdentifier();
    this.expect("lbrace");

    const entries: AssignmentNode[] = [];
    while (!this.check("rbrace")) {
      entries.push(this.parseAssignment());
    }

    const end = this.expect("rbrace");
    return {
      kind: "generator",
      name: name.value,
      entries,
      span: this.mergeSpan(start, end.span),
    };
  }

  private parseDatasourceBlock(start: Span): DatasourceBlockNode {
    const name = this.expectIdentifier();
    this.expect("lbrace");

    const entries: AssignmentNode[] = [];
    while (!this.check("rbrace")) {
      entries.push(this.parseAssignment());
    }

    const end = this.expect("rbrace");
    return {
      kind: "datasource",
      name: name.value,
      entries,
      span: this.mergeSpan(start, end.span),
    };
  }

  private parseEnumBlock(start: Span): EnumBlockNode {
    const name = this.expectIdentifier();
    this.expect("lbrace");

    const members: EnumMemberNode[] = [];
    while (!this.check("rbrace")) {
      members.push(this.parseEnumMember());
    }

    const end = this.expect("rbrace");
    return {
      kind: "enum",
      name: name.value,
      members,
      span: this.mergeSpan(start, end.span),
    };
  }

  private parseEnumMember(): EnumMemberNode {
    const name = this.expectIdentifier();
    const attributes: AttributeNode[] = [];

    while (this.check("at")) {
      attributes.push(this.parseAttribute());
    }

    return {
      kind: "enum_member",
      name: name.value,
      attributes,
      span: this.mergeSpan(name.span, this.lastSpan(attributes, name.span)),
    };
  }

  private parseTypeBlock(start: Span): TypeBlockNode {
    const name = this.expectIdentifier();
    this.expect("lbrace");

    const fields: FieldNode[] = [];
    while (!this.check("rbrace")) {
      if (this.check("atat")) {
        throw new ParserError(
          `Type "${name.value}" tidak mendukung model attribute seperti @@...`,
          this.current().span,
        );
      }

      fields.push(this.parseField());
    }

    const end = this.expect("rbrace");
    return {
      kind: "type",
      name: name.value,
      fields,
      span: this.mergeSpan(start, end.span),
    };
  }

  private parseModelBlock(start: Span): ModelBlockNode {
    const name = this.expectIdentifier();
    this.expect("lbrace");

    const items: Array<FieldNode | ModelAttributeNode> = [];
    while (!this.check("rbrace")) {
      items.push(this.parseModelItem());
    }

    const end = this.expect("rbrace");
    return {
      kind: "model",
      name: name.value,
      items,
      span: this.mergeSpan(start, end.span),
    };
  }

  private parseModelItem(): FieldNode | ModelAttributeNode {
    if (this.check("atat")) {
      return this.parseModelAttribute();
    }

    return this.parseField();
  }

  private parseField(): FieldNode {
    const name = this.expectIdentifier();
    const fieldType = this.parseFieldType();
    const attributes: AttributeNode[] = [];

    while (this.check("at")) {
      attributes.push(this.parseAttribute());
    }

    return {
      kind: "field",
      name: name.value,
      fieldType,
      attributes,
      span: this.mergeSpan(name.span, this.lastSpan(attributes, fieldType.span)),
    };
  }

  private parseFieldType(): FieldTypeNode {
    const baseType = this.expectIdentifier();
    let arity: FieldTypeNode["arity"] = "required";
    let end = baseType.span;

    if (this.match("question")) {
      arity = "optional";
      end = this.previous().span;
    } else if (this.match("lbracket")) {
      const rightBracket = this.expect("rbracket");
      arity = "list";
      end = rightBracket.span;
    }

    return {
      kind: "field_type",
      name: baseType.value,
      arity,
      span: this.mergeSpan(baseType.span, end),
    };
  }

  private parseAssignment(): AssignmentNode {
    const name = this.expectIdentifier();
    this.expect("equal");
    const value = this.parseExpression();

    return {
      kind: "assignment",
      name: name.value,
      value,
      span: this.mergeSpan(name.span, value.span),
    };
  }

  private parseModelAttribute(): ModelAttributeNode {
    const start = this.expect("atat");
    const name = this.expectIdentifier();
    const args = this.check("lparen") ? this.parseArguments() : [];

    return {
      kind: "model_attribute",
      name: name.value,
      args,
      span: this.mergeSpan(start.span, this.lastSpan(args, name.span)),
    };
  }

  private parseAttribute(): AttributeNode {
    const start = this.expect("at");
    const name = this.expectIdentifier();
    const args = this.check("lparen") ? this.parseArguments() : [];

    return {
      kind: "attribute",
      name: name.value,
      args,
      span: this.mergeSpan(start.span, this.lastSpan(args, name.span)),
    };
  }

  private parseArguments(): ArgumentNode[] {
    this.expect("lparen");
    const args: ArgumentNode[] = [];

    if (!this.check("rparen")) {
      do {
        args.push(this.parseArgument());
      } while (this.match("comma"));
    }

    this.expect("rparen");
    return args;
  }

  private parseArgument(): ArgumentNode {
    if (this.check("identifier") && this.peek(1)?.kind === "colon") {
      const name = this.expectIdentifier();
      this.expect("colon");
      const value = this.parseExpression();

      return {
        kind: "named_argument",
        name: name.value,
        value,
        span: this.mergeSpan(name.span, value.span),
      };
    }

    const value = this.parseExpression();
    const arg: PositionalArgumentNode = {
      kind: "argument",
      value,
      span: value.span,
    };
    return arg;
  }

  private parseExpression(): ExpressionNode {
    const token = this.current();

    switch (token.kind) {
      case "string":
        this.advance();
        return {
          kind: "string",
          value: token.value,
          span: token.span,
        };
      case "number":
        this.advance();
        return {
          kind: "number",
          value: Number(token.value),
          raw: token.value,
          span: token.span,
        };
      case "identifier":
        if (token.value === "true" || token.value === "false") {
          this.advance();
          return {
            kind: "boolean",
            value: token.value === "true",
            span: token.span,
          };
        }

        if (this.peek(1)?.kind === "lparen") {
          return this.parseFunctionCall();
        }

        this.advance();
        return {
          kind: "identifier",
          value: token.value,
          span: token.span,
        };
      case "lbracket":
        return this.parseArrayExpression();
      default:
        throw new ParserError(
          `Unexpected token "${token.value || token.kind}" while parsing expression`,
          token.span,
        );
    }
  }

  private parseFunctionCall(): ExpressionNode {
    const callee = this.expectIdentifier();
    const args = this.parseArguments();
    const end = this.previous().span;

    return {
      kind: "function_call",
      callee: callee.value,
      args,
      span: this.mergeSpan(callee.span, end),
    };
  }

  private parseArrayExpression(): ArrayExpressionNode {
    const leftBracket = this.expect("lbracket");
    const items: ExpressionNode[] = [];

    if (!this.check("rbracket")) {
      do {
        items.push(this.parseExpression());
      } while (this.match("comma"));
    }

    const rightBracket = this.expect("rbracket");
    return {
      kind: "array",
      items,
      span: this.mergeSpan(leftBracket.span, rightBracket.span),
    };
  }

  private expectIdentifier(): Token {
    return this.expect("identifier");
  }

  private expect(kind: TokenKind): Token {
    const token = this.current();
    if (token.kind !== kind) {
      throw new ParserError(
        `Expected ${kind}, got ${token.kind}`,
        token.span,
      );
    }

    this.index += 1;
    return token;
  }

  private match(kind: TokenKind): boolean {
    if (!this.check(kind)) {
      return false;
    }

    this.index += 1;
    return true;
  }

  private check(kind: TokenKind): boolean {
    return this.current().kind === kind;
  }

  private current(): Token {
    return this.tokens[this.index] ?? this.tokens[this.tokens.length - 1];
  }

  private previous(): Token {
    return this.tokens[Math.max(0, this.index - 1)];
  }

  private peek(offset: number): Token | undefined {
    return this.tokens[this.index + offset];
  }

  private advance(): Token {
    const token = this.current();
    this.index += 1;
    return token;
  }

  private lastSpan(
    items: Array<{ span: Span }>,
    fallback: Span,
  ): Span {
    return items.length > 0 ? items[items.length - 1].span : fallback;
  }

  private mergeSpan(start: Span, end: Span): Span {
    return {
      start: start.start,
      end: end.end,
      line: start.line,
      column: start.column,
    };
  }
}

export { LexerError };
