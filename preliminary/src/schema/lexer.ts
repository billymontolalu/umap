import type { Span } from "./ast.ts";

export type TokenKind =
  | "identifier"
  | "string"
  | "number"
  | "at"
  | "atat"
  | "lbrace"
  | "rbrace"
  | "lparen"
  | "rparen"
  | "lbracket"
  | "rbracket"
  | "comma"
  | "colon"
  | "equal"
  | "question"
  | "eof";

export interface Token {
  kind: TokenKind;
  value: string;
  span: Span;
}

export class LexerError extends Error {
  readonly span: Span;

  constructor(message: string, span: Span) {
    super(message);
    this.name = "LexerError";
    this.span = span;
  }
}

class Lexer {
  private readonly input: string;
  private index = 0;
  private line = 1;
  private column = 1;

  constructor(input: string) {
    this.input = input;
  }

  tokenize(): Token[] {
    const tokens: Token[] = [];

    while (!this.isAtEnd()) {
      this.skipWhitespaceAndComments();

      if (this.isAtEnd()) {
        break;
      }

      const start = this.mark();
      const char = this.peek();

      switch (char) {
        case "{":
          this.advance();
          tokens.push(this.makeToken("lbrace", "{", start));
          break;
        case "}":
          this.advance();
          tokens.push(this.makeToken("rbrace", "}", start));
          break;
        case "(":
          this.advance();
          tokens.push(this.makeToken("lparen", "(", start));
          break;
        case ")":
          this.advance();
          tokens.push(this.makeToken("rparen", ")", start));
          break;
        case "[":
          this.advance();
          tokens.push(this.makeToken("lbracket", "[", start));
          break;
        case "]":
          this.advance();
          tokens.push(this.makeToken("rbracket", "]", start));
          break;
        case ",":
          this.advance();
          tokens.push(this.makeToken("comma", ",", start));
          break;
        case ":":
          this.advance();
          tokens.push(this.makeToken("colon", ":", start));
          break;
        case "=":
          this.advance();
          tokens.push(this.makeToken("equal", "=", start));
          break;
        case "?":
          this.advance();
          tokens.push(this.makeToken("question", "?", start));
          break;
        case "@":
          this.advance();
          if (this.peek() === "@") {
            this.advance();
            tokens.push(this.makeToken("atat", "@@", start));
          } else {
            tokens.push(this.makeToken("at", "@", start));
          }
          break;
        case "\"":
        case "'":
          tokens.push(this.readString());
          break;
        default:
          if (this.isDigit(char) || (char === "-" && this.isDigit(this.peek(1)))) {
            tokens.push(this.readNumber());
            break;
          }

          if (this.isIdentifierStart(char)) {
            tokens.push(this.readIdentifier());
            break;
          }

          throw new LexerError(`Unexpected character "${char}"`, this.spanFrom(start));
      }
    }

    const eofStart = this.mark();
    tokens.push(this.makeToken("eof", "", eofStart));
    return tokens;
  }

  private skipWhitespaceAndComments(): void {
    while (!this.isAtEnd()) {
      const char = this.peek();
      const next = this.peek(1);

      if (char === " " || char === "\t" || char === "\r" || char === "\n") {
        this.advance();
        continue;
      }

      if (char === "/" && next === "/") {
        this.advance();
        this.advance();
        while (!this.isAtEnd() && this.peek() !== "\n") {
          this.advance();
        }
        continue;
      }

      if (char === "/" && next === "*") {
        const start = this.mark();
        this.advance();
        this.advance();

        while (!(this.peek() === "*" && this.peek(1) === "/")) {
          if (this.isAtEnd()) {
            throw new LexerError("Unterminated block comment", this.spanFrom(start));
          }
          this.advance();
        }

        this.advance();
        this.advance();
        continue;
      }

      break;
    }
  }

  private readIdentifier(): Token {
    const start = this.mark();
    let value = "";

    while (!this.isAtEnd() && this.isIdentifierPart(this.peek())) {
      value += this.advance();
    }

    return this.makeToken("identifier", value, start);
  }

  private readNumber(): Token {
    const start = this.mark();
    let value = "";

    if (this.peek() === "-") {
      value += this.advance();
    }

    while (!this.isAtEnd() && this.isDigit(this.peek())) {
      value += this.advance();
    }

    if (this.peek() === "." && this.isDigit(this.peek(1))) {
      value += this.advance();
      while (!this.isAtEnd() && this.isDigit(this.peek())) {
        value += this.advance();
      }
    }

    return this.makeToken("number", value, start);
  }

  private readString(): Token {
    const quote = this.peek();
    const start = this.mark();
    this.advance();

    let value = "";

    while (!this.isAtEnd() && this.peek() !== quote) {
      const char = this.advance();

      if (char === "\\") {
        if (this.isAtEnd()) {
          throw new LexerError("Unterminated string literal", this.spanFrom(start));
        }

        const escaped = this.advance();
        value += this.decodeEscape(escaped);
        continue;
      }

      value += char;
    }

    if (this.isAtEnd()) {
      throw new LexerError("Unterminated string literal", this.spanFrom(start));
    }

    this.advance();
    return this.makeToken("string", value, start);
  }

  private decodeEscape(char: string): string {
    switch (char) {
      case "\"":
        return "\"";
      case "'":
        return "'";
      case "\\":
        return "\\";
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      default:
        return char;
    }
  }

  private makeToken(kind: TokenKind, value: string, start: Position): Token {
    return {
      kind,
      value,
      span: {
        start: start.index,
        end: this.index,
        line: start.line,
        column: start.column,
      },
    };
  }

  private spanFrom(start: Position): Span {
    return {
      start: start.index,
      end: this.index,
      line: start.line,
      column: start.column,
    };
  }

  private mark(): Position {
    return {
      index: this.index,
      line: this.line,
      column: this.column,
    };
  }

  private peek(offset = 0): string {
    return this.input[this.index + offset] ?? "";
  }

  private advance(): string {
    const char = this.input[this.index] ?? "";
    this.index += 1;

    if (char === "\n") {
      this.line += 1;
      this.column = 1;
    } else {
      this.column += 1;
    }

    return char;
  }

  private isAtEnd(): boolean {
    return this.index >= this.input.length;
  }

  private isDigit(char: string): boolean {
    return char >= "0" && char <= "9";
  }

  private isIdentifierStart(char: string): boolean {
    return (
      (char >= "a" && char <= "z") ||
      (char >= "A" && char <= "Z") ||
      char === "_"
    );
  }

  private isIdentifierPart(char: string): boolean {
    return this.isIdentifierStart(char) || this.isDigit(char);
  }
}

interface Position {
  index: number;
  line: number;
  column: number;
}

export function tokenize(input: string): Token[] {
  return new Lexer(input).tokenize();
}
