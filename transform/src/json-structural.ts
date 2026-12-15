import { createHash } from "node:crypto";
import {
  ASTBuilder, BlockStatement, FunctionDeclaration, Parser, Source, SourceKind,
  Tokenizer, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import {
  jsonStructuralWordEvents, jsonStructuralWordHelpers, jsonStructuralWordQuotes,
} from "./json-structural-words.js";

type StructuralSchedule = "escapes" | "bits" | "classify" | "sparse" | "depth" | "words" | "words-packed" | "late" | "lut" |
  "half" | "half-tail" | "half-prefix" | "half-prefix-first" | "half-prefix-select";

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

const halfHelpers = `
@inline function __structuralBits32(a: v128, b: v128): u64 {
  return <u64><u32>(i8x16.bitmask(a) | (i8x16.bitmask(b) << 16));
}

@inline function __structuralInside32(quotes: u64, previous: bool): u64 {
  let mask = <i32>quotes;
  mask ^= mask << 1;
  mask ^= mask << 2;
  mask ^= mask << 4;
  mask ^= mask << 8;
  mask ^= mask << 16;
  // Sign extension makes lane 31 the outgoing state, even with u64 events.
  return <u64><i64>(previous ? ~mask : mask);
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

const shortInput = `    const a = i8x16.narrow_i16x8_u(load<v128>(ptr), load<v128>(ptr, 16));
    const b = i8x16.narrow_i16x8_u(load<v128>(ptr, 32), load<v128>(ptr, 48));
`;
const simdInput = shortInput + `    const c = i8x16.narrow_i16x8_u(load<v128>(ptr, 64), load<v128>(ptr, 80));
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

function scannerLoop(mode: StructuralSchedule, prefix?: "all" | "first" | "select"): string {
  const half = mode === "half";
  const step = half ? 64 : 128;
  const mask = (lane: (name: string) => string) => half
    ? `__structuralBits32(${lane("a")}, ${lane("b")})` : gather(lane);
  const packedWords = mode === "words-packed";
  const words = mode === "words" || packedWords;
  const wordGroup = packedWords ? "__jsonWordPackedGroup" : "__jsonWordGroup";
  const wordField = packedWords ? "__jsonWordPackedField" : "__jsonWordField";
  const classify = mode === "classify";
  const lut = mode === "lut";
  const late = mode === "late" || lut || half;
  const deferred = classify || late;
  const slashVectors = lut ? vectors.map(v =>
    `      const s${v} = i8x16.shl(${v}Class, 1);\n`).join("") : `      const slash = i8x16.splat(92);
      const sa = i8x16.eq(a, slash), sb = i8x16.eq(b, slash);
` + (half ? "" : "      const sc = i8x16.eq(c, slash), sd = i8x16.eq(d, slash);\n");
  const slashUnion = half ? "v128.or(sa,sb)" : "v128.or(v128.or(sa,sb), v128.or(sc,sd))";
  const slashPresent = lut ? `v128.and(${slashUnion}, i8x16.splat(<i8>0x80))` : slashUnion;
  const escapeCondition = words ? "carried || slashes" : `carried || v128.any_true(${slashPresent})`;
  const closingCandidates = words ? "closingCandidates" :
    mask(v => lut ? `i8x16.shl(${v}Class, 2)` : `i8x16.shl(${v}, 5)`);
  const initialEvents = deferred ? "    let outside: u64 = ~<u64>0;\n" :
    words ? jsonStructuralWordEvents(wordField) : simdEvents;
  const brackets = lut ? classBrackets : half ? mask(v => `__structuralBracket(${v})`) : lateBrackets;
  const quotes = half ? shortInput + `    const quote = i8x16.splat(34);
    const quotes = ${mask(v => `i8x16.eq(${v}, quote)`)};
` : simdQuotes;
  const firstEvent = prefix && prefix !== "all" ? `      if (depth == 1) {
        const first = ptr + usize(ctz(events) << 1);
        if ((load<u16>(first) & 4) != 0) return first + 2;
      }
` : "";
  const lateEvents = `    if (!outside) {
      ptr += ${step};
      continue;
    }
    let events = outside & ${brackets};
    if (events) {
${firstEvent}      const closing = events & ${closingCandidates};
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
  const halfLimit = half ? `  const srcEnd64 = srcEnd >= 64 && u64(srcEnd) <= (u64(memory.size()) << 16) ? srcEnd - 64 : 0;
` : "";
  // Limit the prologue to two half windows so any following wide window
  // still starts at the original 64-unit cadence.
  const prefixLimit = prefix === "select" ? `  let prefixEnd: usize = 0;
  if (ptr <= srcEnd64) {
    const first = load<u16>(ptr);
    if ((first & 0xffdf) == BRACKET_RIGHT) return ptr + 2;
    if (first == QUOTE) prefixEnd = min(srcEnd64, ptr + 64);
  }
` : prefix ? "  const prefixEnd = ptr <= srcEnd64 ? min(srcEnd64, ptr + 64) : 0;\n" : "";
  return `${halfLimit}${prefixLimit}  while (ptr <= ${prefix ? "prefixEnd" : "srcEnd" + step}) {
${words ? jsonStructuralWordQuotes(wordGroup, wordField) : lut ? classQuotes : quotes}    if (!quotes && inString) {
      ptr += ${step};
      continue;
    }
${initialEvents}    if (quotes) {
${words ? `      const slashes = ${wordField}(a, b, c, d, 16);\n` : slashVectors}      let carried = false;
      if (inString) {
        let before = ptr - 2;
        while (before > srcStart && load<u16>(before) == BACK_SLASH) {
          carried = !carried;
          before -= 2;
        }
      }
      let escapedQuotes: u64 = 0;
      if (${escapeCondition}) {
${words ? "" : `        const slashes = ${mask(v => "s" + v)};\n`}        escapedQuotes = quotes & __structuralOddFollowers(slashes, carried);
      }
${mode === "sparse" ? sparseBrackets : ""}      const inside = __structuralInside${half ? "32" : ""}(quotes & ~escapedQuotes, inString);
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
        ptr += ${step};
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
    ptr += ${step};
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

export function scheduleJsonStructural(parser: Parser, mode: StructuralSchedule, armWago = false): Source | false {
  for (const owner of parser.sources) {
    if (!owner.normalizedPath.endsWith("/assembly/util/scanValueEndSimd.ts")) continue;
    if (createHash("sha256").update(ASTBuilder.build(owner)).digest("hex") !== signature) continue;

    const scanner = owner.statements.find(node =>
      node instanceof FunctionDeclaration && node.name.text === "scanCompositeValueEnd_SIMD");
    if (!(scanner instanceof FunctionDeclaration) || !(scanner.body instanceof BlockStatement)) return false;
    const body = scanner.body.statements;
    const wide = body.findIndex(node => node instanceof WhileStatement);
    if (wide < 0) return false;

    const words = mode === "words" || mode === "words-packed";
    const half = mode === "half";
    const prefix = mode === "half-prefix" ? "all" : mode === "half-prefix-first" ? "first" :
      mode === "half-prefix-select" ? "select" : undefined;
    const halfTail = mode === "half-tail" || prefix;
    const primary = halfTail ? armWago ? "sparse" : "late" : mode;
    const prologue = prefix ? "  {\n" + scannerLoop("half", prefix) + "  }\n" : "";
    const source = new Source(SourceKind.User, owner.normalizedPath,
      (words ? jsonStructuralWordHelpers : simdHelpers) + parityHelpers +
      (primary === "depth" ? depthHelpers : primary === "lut" ? classTable : "") +
      (half || halfTail || primary === "late" ? lateHelpers : "") +
      (half || halfTail ? halfHelpers : "") +
      "function __structuralDispatch(): void {\n" + prologue + scannerLoop(primary) +
      (halfTail ? scannerLoop("half") : "") + "}\n" + (words ? wordTail : ""));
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
          !(dispatch.body.statements[half || prefix ? 1 : 0] instanceof WhileStatement)) return false;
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
      // With a valid span the 32-unit loop leaves fewer than 32 units. The
      // original wide loop then runs only for an invalid span, retaining its
      // ordering of loads (and traps) before any early return.
      body.splice(wide, half ? 0 : 1, ...dispatch.body.statements);
      owner.statements.push(...helpers);
      return owner;
    } finally {
      parser.currentSource = previous;
    }
  }
  return false;
}
