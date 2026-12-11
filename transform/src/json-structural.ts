import { createHash } from "node:crypto";
import {
  ASTBuilder, BlockStatement, FunctionDeclaration, Parser, Source, SourceKind,
  Tokenizer, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";

type StructuralSchedule = "escapes" | "bits";

// Preserve the exact delimiter classifier, scanner state, and tail from the
// recognized json-as module. The new loop only replaces its 64-unit window.
const signature = "a6b81700a16c5b7c9c7b15ebd72196acb22b25354ddaea4f3aa00787fdf3af52";

const implementation = `
// The four vectors represent consecutive groups of sixteen UTF-16 lanes.
@inline
function __structuralBits(a: v128, b: v128, c: v128, d: v128): u64 {
  return <u64>i8x16.bitmask(a) | (<u64>i8x16.bitmask(b) << 16) |
    (<u64>i8x16.bitmask(c) << 32) | (<u64>i8x16.bitmask(d) << 48);
}

@inline
function __structuralOddFollowers(slashes: u64, carried: bool): u64 {
  const starts = slashes & ~(slashes << 1);
  const evenEnds = (slashes + (starts & 0x5555555555555555)) & ~slashes;
  const oddEnds = (slashes + (starts & 0xaaaaaaaaaaaaaaaa)) & ~slashes;
  let escaped = (evenEnds & 0xaaaaaaaaaaaaaaaa) | (oddEnds & 0x5555555555555555);
  // Addition carries through the leading run into its first non-slash.
  // When lane zero is not a slash that first non-slash is lane zero itself.
  if (carried) escaped ^= (slashes + 1) & ~slashes;
  return escaped;
}

@inline
function __structuralInside(quotes: u64, previous: bool): u64 {
  quotes ^= quotes << 1;
  quotes ^= quotes << 2;
  quotes ^= quotes << 4;
  quotes ^= quotes << 8;
  quotes ^= quotes << 16;
  quotes ^= quotes << 32;
  return previous ? ~quotes : quotes;
}

function __structuralDispatch(): void {
  while (ptr <= srcEnd128) {
    const a = i8x16.narrow_i16x8_u(load<v128>(ptr), load<v128>(ptr, 16));
    const b = i8x16.narrow_i16x8_u(load<v128>(ptr, 32), load<v128>(ptr, 48));
    const c = i8x16.narrow_i16x8_u(load<v128>(ptr, 64), load<v128>(ptr, 80));
    const d = i8x16.narrow_i16x8_u(load<v128>(ptr, 96), load<v128>(ptr, 112));
    const quote = i8x16.splat(34);
    const quotes = __structuralBits(i8x16.eq(a, quote), i8x16.eq(b, quote),
      i8x16.eq(c, quote), i8x16.eq(d, quote));
    if (!quotes && inString) {
      ptr += 128;
      continue;
    }
    let events =
      <u64>packedStructuralOrQuoteMask(a) | (<u64>packedStructuralOrQuoteMask(b) << 16) |
      (<u64>packedStructuralOrQuoteMask(c) << 32) | (<u64>packedStructuralOrQuoteMask(d) << 48);
    if (quotes) {
      const slash = i8x16.splat(92);
      const sa = i8x16.eq(a, slash), sb = i8x16.eq(b, slash);
      const sc = i8x16.eq(c, slash), sd = i8x16.eq(d, slash);
      let carried = false;
      if (inString) {
        let before = ptr - 2;
        while (before > srcStart && load<u16>(before) == BACK_SLASH) {
          carried = !carried;
          before -= 2;
        }
      }
      let escapedQuotes: u64 = 0;
      if (carried || v128.any_true(v128.or(v128.or(sa,sb), v128.or(sc,sd)))) {
        const slashes = __structuralBits(sa,sb,sc,sd);
        escapedQuotes = quotes & __structuralOddFollowers(slashes, carried);
      }
      const inside = __structuralInside(quotes & ~escapedQuotes, inString);
      if ((escapedQuotes & ~inside) != 0) {
        // A stray backslash outside a string must not suppress an opening quote.
        while (events) {
          const eventPtr = ptr + usize(ctz(events) << 1);
          events &= events - 1;
          const code = load<u16>(eventPtr);
          if (code == QUOTE) {
            if (!inString) inString = true;
            else {
              let before = eventPtr - 2;
              let escaped = false;
              while (before > srcStart && load<u16>(before) == BACK_SLASH) {
                escaped = !escaped;
                before -= 2;
              }
              if (!escaped) inString = false;
            }
          } else if (!inString) {
            const folded = code & 0xffdf;
            if (folded == BRACKET_LEFT) depth++;
            else if (folded == BRACKET_RIGHT && --depth == 0) return eventPtr + 2;
          }
        }
        ptr += 128;
        continue;
      }
      inString = <i64>inside < 0;
      events &= ~inside & ~quotes;
    }
    if (STRUCTURAL_MODE == 2 && events) {
      // Bit two distinguishes closing brackets and braces from opening ones.
      const closing = events & __structuralBits(
        i8x16.shl(a, 5), i8x16.shl(b, 5), i8x16.shl(c, 5), i8x16.shl(d, 5),
      );
      const count = <i32>popcnt(closing);
      if (depth > count) {
        // No prefix can close the root when there are fewer closes than depth.
        depth += <i32>popcnt(events) - 2 * count;
      } else {
        while (events) {
          const bit = events & -events;
          events &= events - 1;
          if ((bit & closing) == 0) depth++;
          else if (--depth == 0) return ptr + usize(ctz(bit) << 1) + 2;
        }
      }
    } else {
      while (events) {
        const eventPtr = ptr + usize(ctz(events) << 1);
        events &= events - 1;
        const folded = load<u16>(eventPtr) & 0xffdf;
        if (folded == BRACKET_LEFT) depth++;
        else if (folded == BRACKET_RIGHT && --depth == 0) return eventPtr + 2;
      }
    }
    ptr += 128;
  }

}
`;

export function scheduleJsonStructural(parser: Parser, mode: StructuralSchedule): boolean {
  for (const owner of parser.sources) {
    if (!owner.normalizedPath.endsWith("/assembly/util/scanValueEndSimd.ts")) continue;
    if (createHash("sha256").update(ASTBuilder.build(owner)).digest("hex") !== signature) continue;

    const scanner = owner.statements.find(node =>
      node instanceof FunctionDeclaration && node.name.text === "scanCompositeValueEnd_SIMD");
    if (!(scanner instanceof FunctionDeclaration) || !(scanner.body instanceof BlockStatement)) return false;
    const body = scanner.body.statements;
    const wide = body.findIndex(node => node instanceof WhileStatement);
    if (wide < 0) return false;

    const source = new Source(SourceKind.User, owner.normalizedPath,
      implementation.replace("STRUCTURAL_MODE", mode === "bits" ? "2" : "1"));
    const tokenizer = new Tokenizer(source);
    const previous = parser.currentSource;
    parser.currentSource = owner;
    try {
      const helpers: FunctionDeclaration[] = [];
      for (let i = 0; i < 3; i++) {
        const helper = parser.parseTopLevelStatement(tokenizer);
        if (!(helper instanceof FunctionDeclaration)) return false;
        helpers.push(helper);
      }
      const dispatch = parser.parseTopLevelStatement(tokenizer);
      if (!(dispatch instanceof FunctionDeclaration) || !(dispatch.body instanceof BlockStatement) ||
          !(dispatch.body.statements[0] instanceof WhileStatement)) return false;
      body[wide] = dispatch.body.statements[0];
      owner.statements.push(...helpers);
      return true;
    } finally {
      parser.currentSource = previous;
    }
  }
  return false;
}
