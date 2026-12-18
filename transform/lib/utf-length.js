import { BlockStatement, FunctionDeclaration, Source, Tokenizer, } from "assemblyscript/dist/assemblyscript.js";
import { matchUtfLengthCounters } from "./utf-length-pattern.js";
const asciiPrefix = `
  while (pos <= len - 32) {
    const p = src + (<usize>pos << 1);
    const a = v128.or(v128.load(p), v128.load(p, 16));
    const b = v128.or(v128.load(p, 32), v128.load(p, 48));
    if (v128.any_true(v128.and(v128.or(a,b), i16x8.splat(-128)))) break;
    pos += 32;
  }
`;
const entryDispatch = (outline) => `
  if (ASC_FEATURE_SIMD${outline ? " && len >= 256" : ""}) {
    const prefix = __lengthSeams(src, len);
    i = <i32>(prefix >> 32);
    total = <i32>prefix;
  }
`;
const resumeDispatch = `
  if (len - i >= 256 && len <= 0x7fffffdf &&
      <u64>src + (<u64><u32>len << 1) <= (<u64>memory.size() << 16)) {
    const prefix = __lengthSeams(src + (<usize>i << 1), len - i);
    i += <i32>(prefix >> 32);
    total += <i32>prefix;
  }
`;
const outlinedDispatch = `
  if (len - i >= 256) {
    const prefix = __lengthSeams(src, len, i);
    i += <i32>(prefix >> 32);
    total += <i32>prefix;
  }
`;
const kernel = (mode) => {
    const resume = mode === "outlined";
    const outline = resume || mode === "outlined-ascii";
    return `
@inline
function __lengthHigh(a: v128, b: v128): v128 {
  return i8x16.shuffle(a,b, 1,3,5,7,9,11,13,15,17,19,21,23,25,27,29,31);
}

@inline
function __lengthLow(a: v128, b: v128): v128 {
  return i8x16.shuffle(a,b, 0,2,4,6,8,10,12,14,16,18,20,22,24,26,28,30);
}

@inline
function __lengthTags(high: v128): v128 {
  return i8x16.eq(v128.and(high, i8x16.splat(-8)), i8x16.splat(-40));
}

@inline
function __lengthWidths(sum: v128, high: v128, lo: v128): v128 {
  const ascii = i8x16.eq(v128.or(high, i8x16.shr_u(lo, 7)), i8x16.splat(0));
  const short = i8x16.lt_u(high, i8x16.splat(8));
  // Count the bytes omitted from the maximum width of three bytes per unit.
  return i8x16.sub(i8x16.sub(sum, ascii), short);
}

@inline
function __lengthCarry(a: v128, b: v128): i32 {
  const tagsA = __lengthTags(a), tagsB = __lengthTags(b);
  if (!v128.any_true(v128.or(tagsA, tagsB))) return 0;
  const lowA = v128.and(tagsA, i8x16.shl(a, 5));
  const lowB = v128.and(tagsB, i8x16.shl(b, 5));
  const tags = <u32>i8x16.bitmask(tagsA) | (<u32>i8x16.bitmask(tagsB) << 16);
  const low = <u32>i8x16.bitmask(lowA) | (<u32>i8x16.bitmask(lowB) << 16);
  const high = tags ^ low;
  if (low != high << 1) return -1;
  // Low byte is the width correction. Bit 8 requests one more unit.
  return (2 * popcnt(low)) | <i32>((high >> 31) << 8);
}

${outline ? "" : "@inline"}
function __lengthSeams(src: usize, len: i32${resume ? ", first: i32" : ""}): u64 {
  // A valid pair crossing the original vector boundary can keep this scan
  // running after the source would enter its scalar tail. Check the whole
  // span so a later wide access cannot introduce a trap before validation.
  // Keep the original signed i + 32 behavior when that bound could wrap.
  if (${resume ? "len - first" : "len"} < 256 || len > 0x7fffffdf ||
      <u64>src + (<u64><u32>len << 1) > (<u64>memory.size() << 16)) return 0;
  let pos = ${resume ? "first" : "0"};
${mode === "ascii" || mode === "outlined-ascii" ? asciiPrefix : ""}  let total = ${resume ? "0" : "pos"};
  while (pos <= len - 32) {
    // Each lane in the merged sum receives at most 128 increments.
    const limit = pos + min<i32>(len - pos, 1024);
    let aSum = i8x16.splat(0), bSum = i8x16.splat(0);
    let gross = 0;
    let rejected = false;
    while (pos <= limit - 32) {
      const p = src + (<usize>pos << 1);
      const a = v128.load(p), b = v128.load(p, 16);
      const c = v128.load(p, 32), d = v128.load(p, 48);
      const any = v128.or(v128.or(a,b), v128.or(c,d));
      if (!v128.any_true(v128.and(any, i16x8.splat(-128)))) {
        gross += 32;
        pos += 32;
        continue;
      }
      const hiA = __lengthHigh(a,b), hiB = __lengthHigh(c,d);
      const correction = __lengthCarry(hiA, hiB);
      if (correction < 0) { rejected = true; break; }
      const carry = correction >> 8;
      if (carry && (pos + 32 == len || (load<u16>(p, 64) & 0xfc00) != 0xdc00)) {
        rejected = true;
        break;
      }
      aSum = __lengthWidths(aSum, hiA, __lengthLow(a,b));
      bSum = __lengthWidths(bSum, hiB, __lengthLow(c,d));
      // The last high surrogate contributes three bytes in the width sum.
      // Its validated partner, outside the vectors, adds the fourth.
      gross += 96 + carry - (correction & 255);
      pos += 32 + carry;
    }
    const bytes = i8x16.add(aSum,bSum);
    const words = i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(bytes));
    total += gross - (i32x4.extract_lane(words,0) + i32x4.extract_lane(words,1) +
                      i32x4.extract_lane(words,2) + i32x4.extract_lane(words,3));
    if (rejected) break;
  }
  return (<u64><u32>${resume ? "(pos - first)" : "pos"} << 32) | <u32>total;
}
`;
};
export function scheduleUtf16Length(parser, mode) {
    const helpers = new Map();
    const candidates = [...matchUtfLengthCounters(parser)];
    for (const { owner, body, wide, src, len, cursor, total } of candidates) {
        const resume = mode === "resume" || mode === "outlined";
        const dispatch = mode === "outlined" ? outlinedDispatch : mode === "resume" ? resumeDispatch :
            entryDispatch(mode === "outlined-ascii");
        const names = new Map([["src", src], ["len", len], ["i", cursor], ["total", total]]);
        let local = "prefix";
        while ([src, len, cursor, total].includes(local))
            local += "_";
        names.set("prefix", local);
        const existing = helpers.has(owner);
        const text = (existing ? "" : kernel(mode)) + "function __lengthDispatch(): void {\n" +
            dispatch.replace(/[A-Za-z_$][\w$]*/g, name => names.get(name) ?? name) + "\n}";
        const tokenizer = new Tokenizer(new Source(0, owner.normalizedPath, text));
        const previous = parser.currentSource;
        const declarations = [];
        parser.currentSource = owner;
        try {
            for (let i = 0; i < (existing ? 1 : 7); i++) {
                const declaration = parser.parseTopLevelStatement(tokenizer);
                if (!(declaration instanceof FunctionDeclaration))
                    break;
                declarations.push(declaration);
            }
        }
        finally {
            parser.currentSource = previous;
        }
        if (declarations.length !== (existing ? 1 : 7))
            continue;
        const fragment = declarations.pop()?.body;
        if (!(fragment instanceof BlockStatement))
            continue;
        owner.statements.push(...declarations);
        if (resume)
            wide.statements.splice(1, 0, ...fragment.statements);
        else
            body.statements.splice(3, 0, ...fragment.statements);
        helpers.set(owner, owner.internalPath + "/__lengthSeams");
    }
    return [...helpers.values()];
}
