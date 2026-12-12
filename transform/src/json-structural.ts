import { createHash } from "node:crypto";
import {
  ASTBuilder, BlockStatement, FunctionDeclaration, Parser, Source, SourceKind,
  Tokenizer, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import {
  jsonStructuralWordEvents, jsonStructuralWordHelpers, jsonStructuralWordQuotes,
} from "./json-structural-words.js";

type StructuralSchedule = "escapes" | "bits" | "classify" | "sparse" | "depth" | "words" | "late" | "lut";

// The SIMD inputs and control flow must match the expected scanner.
const signature = "a6b81700a16c5b7c9c7b15ebd72196acb22b25354ddaea4f3aa00787fdf3af52";

const simdHelpers = `
@inline
function __structuralBits(a: v128, b: v128, c: v128, d: v128): u64 {
  return <u64>i8x16.bitmask(a) | (<u64>i8x16.bitmask(b) << 16) |
    (<u64>i8x16.bitmask(c) << 32) | (<u64>i8x16.bitmask(d) << 48);
}
`;

const parityHelpers = `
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
`;

const depthHelpers = `
@inline
function __structuralBytePrefixes(bits: u64): u64 {
  bits -= (bits >> 1) & 0x5555555555555555;
  bits = (bits & 0x3333333333333333) + ((bits >> 2) & 0x3333333333333333);
  return ((bits + (bits >> 4)) & 0x0f0f0f0f0f0f0f0f) * 0x0101010101010101;
}

@inline
function __structuralUnsafeDepth(opening: u64, closing: u64, depth: i32): u64 {
  // Within each byte, assume all closes come before its opens. A zero flag
  // proves depth stays positive for every actual event order in that byte.
  const top: u64 = 0x8080808080808080;
  const opensBefore = __structuralBytePrefixes(opening) << 8;
  const closesThrough = __structuralBytePrefixes(closing);
  const available = opensBefore + u64(depth) * 0x0101010101010101;
  return ~((available | top) - closesThrough - 0x0101010101010101) & top;
}
`;

const depthDispatch = `
        if (count >= 8) {
          // Here depth <= count, so the packed sums and guard bits fit.
          const unsafe = __structuralUnsafeDepth(events ^ closing, closing, depth);
          if (!unsafe) {
            depth += <i32>popcnt(events) - 2 * count;
            ptr += 128;
            continue;
          }
          const firstByte = ctz(unsafe) & ~7;
          if (firstByte != 0) {
            const skipped = (u64(1) << firstByte) - 1;
            depth += <i32>popcnt(events & skipped) - 2 * <i32>popcnt(closing & skipped);
            events &= ~skipped;
          }
        }
`;

const simdInput = `    const a = i8x16.narrow_i16x8_u(load<v128>(ptr), load<v128>(ptr, 16));
    const b = i8x16.narrow_i16x8_u(load<v128>(ptr, 32), load<v128>(ptr, 48));
    const c = i8x16.narrow_i16x8_u(load<v128>(ptr, 64), load<v128>(ptr, 80));
    const d = i8x16.narrow_i16x8_u(load<v128>(ptr, 96), load<v128>(ptr, 112));
`;

const simdQuotes = simdInput + `    const quote = i8x16.splat(34);
    const quotes = __structuralBits(i8x16.eq(a, quote), i8x16.eq(b, quote),
      i8x16.eq(c, quote), i8x16.eq(d, quote));
`;

const lateHelpers = `
@inline function __structuralBracket(packed: v128): v128 {
  return i8x16.eq(v128.and(i8x16.sub(packed, i8x16.splat(91)), i8x16.splat(<i8>0xdd)),
    i8x16.splat(0));
}
`;

const classTable = `
@inline function __structuralClass(packed: v128): v128 {
  // Bit 7 marks quotes, bit 6 marks slashes, bit 4 marks both brackets,
  // and bit 5 distinguishes closing brackets.
  const lo = i8x16.swizzle(i8x16(0,0,-128,0,0,0,0,0,0,0,0,16,64,48,0,0),
    v128.and(packed, i8x16.splat(15)));
  const hi = i8x16.swizzle(i8x16(0,0,-128,0,0,112,0,48,0,0,0,0,0,0,0,0),
    i8x16.shr_u(packed, 4));
  return v128.and(lo, hi);
}
`;

const vectors = ["a", "b", "c", "d"];
const gather = (lane: (name: string) => string) => `__structuralBits(${vectors.map(lane).join(", ")})`;
const classQuotes = simdInput + vectors.map(vector =>
  `    const ${vector}Class = __structuralClass(${vector});\n`).join("") +
  `    const quotes = ${gather(v => v + "Class")};\n`;
const lateBrackets = gather(v => `__structuralBracket(${v})`);
const classBrackets = gather(v => `i8x16.shl(${v}Class, 3)`);

const simdEvents = `    let events =
      <u64>packedStructuralOrQuoteMask(a) | (<u64>packedStructuralOrQuoteMask(b) << 16) |
      (<u64>packedStructuralOrQuoteMask(c) << 32) | (<u64>packedStructuralOrQuoteMask(d) << 48);
`;

const classifiedEvents = `    const fold = i8x16.splat(<i8>0xdf);
    const af = v128.and(a, fold), bf = v128.and(b, fold);
    const cf = v128.and(c, fold), df = v128.and(d, fold);
    const left = i8x16.splat(91), right = i8x16.splat(93);
    const opening = outside & __structuralBits(
      i8x16.eq(af, left), i8x16.eq(bf, left), i8x16.eq(cf, left), i8x16.eq(df, left),
    );
    const closing = outside & __structuralBits(
      i8x16.eq(af, right), i8x16.eq(bf, right), i8x16.eq(cf, right), i8x16.eq(df, right),
    );
    let events = opening | closing;
    if (events) {
`;

// With at most one bracket, only its quote prefix and the final carry matter.
const sparseBrackets = `      if (!escapedQuotes) {
        const brackets = events & ~quotes;
        if ((brackets & (brackets - 1)) == 0) {
          if (brackets &&
              (inString == ((popcnt(quotes & (brackets - 1)) & 1) != 0))) {
            const eventPtr = ptr + usize(ctz(brackets) << 1);
            if ((load<u16>(eventPtr) & 4) == 0) depth++;
            else if (--depth == 0) return eventPtr + 2;
          }
          inString = inString != ((popcnt(quotes) & 1) != 0);
          ptr += 128;
          continue;
        }
      }
`;

function scannerLoop(mode: StructuralSchedule): string {
  const words = mode === "words";
  const classify = mode === "classify";
  const lut = mode === "lut";
  const late = mode === "late" || lut;
  const deferred = classify || late;
  const slashVectors = lut ? vectors.map(v =>
    `      const s${v} = i8x16.shl(${v}Class, 1);\n`).join("") : `      const slash = i8x16.splat(92);
      const sa = i8x16.eq(a, slash), sb = i8x16.eq(b, slash);
      const sc = i8x16.eq(c, slash), sd = i8x16.eq(d, slash);
`;
  const slashUnion = "v128.or(v128.or(sa,sb), v128.or(sc,sd))";
  const slashPresent = lut ? `v128.and(${slashUnion}, i8x16.splat(<i8>0x80))` : slashUnion;
  const escapeCondition = words ? "carried || slashes" : `carried || v128.any_true(${slashPresent})`;
  const closingCandidates = words ? "closingCandidates" : lut ? gather(v => `i8x16.shl(${v}Class, 2)`) : `__structuralBits(
        i8x16.shl(a, 5), i8x16.shl(b, 5), i8x16.shl(c, 5), i8x16.shl(d, 5),
      )`;
  const initialEvents = deferred ? "    let outside: u64 = ~<u64>0;\n" :
    words ? jsonStructuralWordEvents : simdEvents;
  const brackets = lut ? classBrackets : lateBrackets;
  const lateEvents = `    if (!outside) {
      ptr += 128;
      continue;
    }
    let events = outside & ${brackets};
    if (events) {
      const closing = events & ${closingCandidates};
`;
  const remainingEvents = deferred ? `      outside = ~inside;
    }
${late ? lateEvents : classifiedEvents}` : `      events &= ~inside & ~quotes;
    }
    if (${mode === "escapes" ? 1 : 2} == 2 && events) {
      const closing = events & ${closingCandidates};
`;
  const sparseEvents = ` else {
      while (events) {
        const eventPtr = ptr + usize(ctz(events) << 1);
        events &= events - 1;
        const folded = load<u16>(eventPtr) & 0xffdf;
        if (folded == BRACKET_LEFT) depth++;
        else if (folded == BRACKET_RIGHT && --depth == 0) return eventPtr + 2;
      }
    }`;
  return `
function __structuralDispatch(): void {
  while (ptr <= srcEnd128) {
${words ? jsonStructuralWordQuotes : lut ? classQuotes : simdQuotes}    if (!quotes && inString) {
      ptr += 128;
      continue;
    }
${initialEvents}    if (quotes) {
${words ? "      const slashes = __jsonWordField(a, b, c, d, 16);\n" : slashVectors}      let carried = false;
      if (inString) {
        let before = ptr - 2;
        while (before > srcStart && load<u16>(before) == BACK_SLASH) {
          carried = !carried;
          before -= 2;
        }
      }
      let escapedQuotes: u64 = 0;
      if (${escapeCondition}) {
${words ? "" : "        const slashes = __structuralBits(sa,sb,sc,sd);\n"}        escapedQuotes = quotes & __structuralOddFollowers(slashes, carried);
      }
${mode === "sparse" ? sparseBrackets : ""}      const inside = __structuralInside(quotes & ~escapedQuotes, inString);
      if ((escapedQuotes & ~inside) != 0) {
        // A stray backslash outside a string must not suppress an opening quote.
${late ? `        let events = quotes | ${brackets};\n` :
    classify ? simdEvents.replace(/^    /gm, "        ") : ""}        while (events) {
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
${remainingEvents}      const count = <i32>popcnt(closing);
      if (depth > count) {
        // No prefix can close the root when there are fewer closes than depth.
        depth += ${classify ? "<i32>popcnt(opening) - count" : "<i32>popcnt(events) - 2 * count"};
      } else {
${mode === "depth" ? depthDispatch : ""}
        while (events) {
          const bit = events & -events;
          events &= events - 1;
          if ((bit & closing) == 0) depth++;
          else if (--depth == 0) return ptr + usize(ctz(bit) << 1) + 2;
        }
      }
    }${deferred ? "" : sparseEvents}
    ptr += 128;
  }
}
`;
}

const wordTail = `
function __structuralWordTail(): void {
  {
    const mask = i32(__jsonWordQuoteMask(load<u64>(srcStart)) |
      (__jsonWordQuoteMask(load<u64>(srcStart, 8)) << 4));
  }
  {
    let mask = i32(__jsonWordEventMask(load<u64>(ptr)) |
      (__jsonWordEventMask(load<u64>(ptr, 8)) << 4));
  }
  {
    const mask = i32(__jsonWordTerminatorMask(load<u64>(srcStart)) |
      (__jsonWordTerminatorMask(load<u64>(srcStart, 8)) << 4));
  }
}
`;

function loops(source: Source, name: string): BlockStatement[] {
  const declaration = source.statements.find(node =>
    node instanceof FunctionDeclaration && node.name.text === name);
  if (!(declaration instanceof FunctionDeclaration) || !(declaration.body instanceof BlockStatement)) return [];
  return declaration.body.statements.flatMap(node =>
    node instanceof WhileStatement && node.body instanceof BlockStatement ? [node.body] : []);
}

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

    const words = mode === "words";
    const source = new Source(SourceKind.User, owner.normalizedPath,
      (words ? jsonStructuralWordHelpers : simdHelpers) + parityHelpers + (mode === "depth" ? depthHelpers :
        mode === "late" ? lateHelpers : mode === "lut" ? classTable : "") +
      scannerLoop(mode) + (words ? wordTail : ""));
    const tokenizer = new Tokenizer(source);
    const previous = parser.currentSource;
    parser.currentSource = owner;
    try {
      const helpers: FunctionDeclaration[] = [];
      let dispatch = parser.parseTopLevelStatement(tokenizer);
      while (dispatch instanceof FunctionDeclaration && dispatch.name.text !== "__structuralDispatch") {
        helpers.push(dispatch);
        dispatch = parser.parseTopLevelStatement(tokenizer);
      }
      if (!(dispatch instanceof FunctionDeclaration) || !(dispatch.body instanceof BlockStatement) ||
          !(dispatch.body.statements[0] instanceof WhileStatement)) return false;
      if (words) {
        const quoteTail = loops(owner, "scanQuotedValueEnd_SIMD")[0];
        const compositeTail = loops(owner, "scanCompositeValueEnd_SIMD")[1];
        const scalarTail = loops(owner, "scanScalarValueEnd_SIMD")[0];
        if (!quoteTail || !compositeTail || !scalarTail) return false;
        const tail = parser.parseTopLevelStatement(tokenizer);
        if (!(tail instanceof FunctionDeclaration) || !(tail.body instanceof BlockStatement)) return false;
        const [quote, composite, scalar] = tail.body.statements;
        if (!(quote instanceof BlockStatement) || !(composite instanceof BlockStatement) ||
            !(scalar instanceof BlockStatement)) return false;
        quoteTail.statements.splice(0, 2, quote.statements[0]);
        compositeTail.statements.splice(0, 1, composite.statements[0]);
        scalarTail.statements.splice(0, 1, scalar.statements[0]);
      }
      body[wide] = dispatch.body.statements[0];
      owner.statements.push(...helpers);
      return true;
    } finally {
      parser.currentSource = previous;
    }
  }
  return false;
}
