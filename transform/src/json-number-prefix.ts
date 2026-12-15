import { createHash } from "node:crypto";
import {
  ASTBuilder, BlockStatement, FunctionDeclaration, Parser, Source, SourceKind, Tokenizer,
} from "assemblyscript/dist/assemblyscript.js";

const numberSignature = "af9720f0dc5c51952d278a8497f89e0111db3c368a58fa7835b7324bb2e99d75";
const digitSignature = "bd3bd5265cddbb75a05320cce910e4ecdb88960d1ea95fd7a0f4ff74f257bfcf";

export type JsonNumberPrefix = "word" | "peel";

function matches(fn: FunctionDeclaration | undefined, signature: string): fn is FunctionDeclaration {
  return fn !== undefined && createHash("sha256").update(ASTBuilder.build(fn)).digest("hex") === signature;
}

/** Replace the short digit prefix and pass long tokens to the existing scanner. */
export function scheduleJsonNumberPrefix(parser: Parser, mode: JsonNumberPrefix): boolean {
  for (const owner of parser.sources) {
    if (!owner.normalizedPath.endsWith("/assembly/deserialize/cursor.ts")) continue;
    const find = (name: string) => owner.statements.find((stmt): stmt is FunctionDeclaration =>
      stmt instanceof FunctionDeclaration && stmt.name.text === name);
    const scan = find("scanCursorNumberFromCode");
    if (!matches(scan, numberSignature) || !(scan.body instanceof BlockStatement) ||
        !matches(find("digit"), digitSignature)) continue;

    // Start after the lead digit. Optionally peel the next code unit so one-digit
    // integers retain their existing exit. The same-page guard preserves the
    // upstream read order at the end of linear memory.
    const width = mode === "peel" ? 6 : 8;
    const load = mode === "peel" ? "load<u64>(ptr - 2) >> 16" : "load<u64>(ptr)";
    const preceding = mode === "peel" ? "ptr >= 2 && " : "";
    const template = `
      if (JSON_MODE == JSONMode.SIMD && ${preceding}(ptr & 65535) <= ${65536 - width}) {
        const word = ${load};
        const shifted = word - 0x0030003000300030;
        // Subtraction or addition can affect later invalid lanes. Neither
        // can carry through a prefix of valid digits, and the first invalid
        // lane always sets at least one bit above its low nibble.
        const invalid = (shifted | (shifted + 0x0006000600060006)) &
          ${mode === "peel" ? "0x0000fff0fff0fff0" : "0xfff0fff0fff0fff0"};
        if (invalid) {
          const offset = <i32>ctz(invalid) & ~15;
          code = <u16>((word >> offset) & 0xffff);
          ptr += usize(offset >> 3);
          break;
        }
        ptr = scanDigits(ptr + ${width}, end);
        if (ptr >= end) return ptr;
        code = load<u16>(ptr);
        break;
      }
`;
    const original = ASTBuilder.build(scan);
    const prefix = "else if (JSON_MODE != JSONMode.NAIVE && end - ptr >= 10) {\n    do {\n      ptr += 2;";
    const first = "code = load<u16>(ptr);\n      if (!digit(code)) break;\n;";
    const anchor = mode === "peel" ? prefix + "\n      " + first + "\n      ptr += 2;" : prefix;
    if (!original.includes(anchor)) return false;
    const source = new Source(SourceKind.User, owner.normalizedPath, original.replace(anchor, anchor + template));
    const previous = parser.currentSource;
    parser.currentSource = owner;
    try {
      const fragment = parser.parseTopLevelStatement(new Tokenizer(source));
      if (!(fragment instanceof FunctionDeclaration) || !(fragment.body instanceof BlockStatement)) return false;
      scan.body.statements = fragment.body.statements;
      return true;
    } finally {
      parser.currentSource = previous;
    }
  }
  return false;
}
