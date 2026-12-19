import { createHash } from "node:crypto";
import { scheduleUtfDecodeDispatch, type UtfDecodeDispatch } from "./utf-decode-dispatch.js";
import {
  scheduleUtfEncodeLengths, scheduleUtfEncodeMasks, scheduleUtfBmpEncode, scheduleUtfEncodeProbes, scheduleUtfSupplementaryEncode, wrapUtfBmpPrefix,
  scheduleUtfSampledEncoder, scheduleUtfTwoByteEncode,
  type UtfBmpSchedule, type UtfEncodeSchedule, type UtfEncodeLengths, type UtfEncodeProbes, type UtfTwoByteEncode,
} from "./utf-supplementary-encode.js";
import {
  ASTBuilder, BlockStatement, CommonFlags, FunctionDeclaration, IfStatement, ImportStatement, Node, Parser, Source, SourceKind, Tokenizer,
  VariableStatement, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";

// These signatures describe the parsed decoder, its ASCII branch and the
// declarations that supply the two lookup addresses. Resolve the imports from
// the decoder so a renamed file retains the same proof.
const recognized = new Map([
  ["utf8", "17da1511bb203190bd69b20daf901638dc0ff6ac7f9b97b20a1ffb720212ec59"],
  ["common", "4b43dfe185473d1cfb37ebd8952739e41abbfc22bc39eac5da3947875e6d7166"],
  ["tables", "3d275bf5548365ad3ba14c7ada8ba9ef943259f4cc17cd7c72edfce26e7cae00"],
]);

function pinnedSource(source: Source, name: string): boolean {
  try {
    return createHash("sha256").update(ASTBuilder.build(source)).digest("hex") === recognized.get(name);
  } catch {
    // ASTBuilder does not serialize every otherwise valid AssemblyScript AST.
    // An unrecognized source must not make an ordinary build fail.
    return false;
  }
}

const validateCodePoints = `
    const lo = i32x4.min_u(i32x4.min_u(p, q), i32x4.min_u(r, s));
    const hi = i32x4.max_u(i32x4.max_u(p, q), i32x4.max_u(r, s));
    if (v128.any_true(v128.or(i32x4.lt_u(lo, i32x4.splat(0x10000)),
                              i32x4.gt_u(hi, i32x4.splat(0x10ffff))))) break;
`;

// After subtracting 0x10000 in unsigned lanes, a legal point fits in 20 bits.
// The same biased lanes then supply both halves of each surrogate pair.
const validateBiased = `
    const bits = v128.or(v128.or(p, q), v128.or(r, s));
    if (v128.any_true(v128.and(bits, i32x4.splat(0xfff00000)))) break;
`;

export type SupplementaryPacking = "packed" | "dot" | "hybrid" | "hybrid-dot" | "half" | "words";

function wordGroupStart(packing: SupplementaryPacking | undefined): number {
  switch (packing) {
    case "words": return 0;
    case "half": return 2;
    case "hybrid":
    case "hybrid-dot": return 3;
    default: return 4;
  }
}

const packedCodePoints = (dot: boolean) => `
  // Reverse the bytes inside each point, then close the two-bit gaps
  // within each pair and the four-bit gap between the two pairs.
  const bytes = i8x16.shuffle(input, input, 3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12);
  const pairs = v128.or(v128.and(bytes, i32x4.splat(0x003f003f)),
    v128.and(i32x4.shr_u(bytes, 2), i32x4.splat(0x01c00fc0)));
  const code = ${dot ?
    "i32x4.dot_i16x8_s(pairs, i16x8(1, 4096, 1, 4096, 1, 4096, 1, 4096))" :
    "v128.or(v128.and(pairs, i32x4.splat(0xfff)), v128.and(i32x4.shr_u(pairs, 4), i32x4.splat(0x1ff000)))"};
  return i32x4.sub(code, i32x4.splat(0x10000));
`;

export const wordCodePoints = `
@inline function __asSimdUtfWordPoints(input: u64): u64 {
  const points = ((input & 0x0000000700000007) << 18) | ((input & 0x00003f0000003f00) << 4) |
    ((input >> 10) & 0x00000fc000000fc0) | ((input >> 24) & 0x0000003f0000003f);
  // A borrow across lanes is possible only if the low point is invalid.
  // Its high bits then force the validation below to reject both lanes.
  return points - 0x0001000000010000;
}

@inline function __asSimdUtfWordPairs(points: u64): u64 {
  return 0xdc00d800dc00d800 | ((points >> 10) & 0x000003ff000003ff) |
    ((points & 0x000003ff000003ff) << 16);
}
`;

const vectorTail = `
    const tail = __asSimdUtfPair(s);
    v128.store64_lane(out, tail, 0, 48);
    v128.store32_lane(out, tail, 2, 56);
`;

const orTree = (values: string[]): string => {
  if (values.length === 1) return values[0];
  const middle = Math.ceil(values.length / 2);
  return `v128.or(${orTree(values.slice(0, middle))}, ${orTree(values.slice(middle))})`;
};

function mixedGroup(simdCount: number): string {
  const letters = ["a", "b", "c", "d"];
  const vector = letters.slice(0, simdCount);
  const words = letters.slice(simdCount).flatMap(letter => [letter + "0", letter + "1"]);
  const pointNames = ["p", "q", "r", "s"];
  const point = (input: string) => pointNames[letters.indexOf(input[0])] + input.slice(1);
  const offset = (input: string) => letters.indexOf(input[0]) * 16 + (input.endsWith("1") ? 8 : 0);
  const vectorTags = vector.length ? `const tags = ${orTree(vector.map(x => `__asSimdUtfShape(${x})`))};` : "";
  const wordTags = words.map(x => `(${x} ^ 0x808080f0808080f0)`).join(" | ");
  const wordCheck = `((${words.map(point).join(" | ")}) & 0xfff00000fff00000) != 0`;
  const vectorCheck = vector.length
    ? ` || v128.any_true(v128.and(${orTree(vector.map(point))}, i32x4.splat(0xfff00000)))` : "";
  return `
    ${vector.map(x => `const ${x} = v128.load(ptr, ${offset(x)});`).join("\n    ")}
    ${words.map(x => `const ${x} = load<u64>(ptr, ${offset(x)});`).join("\n    ")}
    ${vectorTags}
    if (((${wordTags}) & 0xc0c0c0f8c0c0c0f8) != 0) break;
    ${vector.length ? "if (v128.any_true(tags)) break;" : ""}
    ${vector.map(x => `const ${point(x)} = __asSimdUtfCodePoints(${x});`).join("\n    ")}
    ${words.map(x => `const ${point(x)} = __asSimdUtfWordPoints(${x});`).join("\n    ")}
    if (${wordCheck}${vectorCheck}) break;
    const out = dst + <usize>pos;
    ${vector.map(x => `v128.store(out, __asSimdUtfPair(${point(x)}), ${offset(x)});`).join("\n    ")}
    ${words.map(x => offset(x) === 56
      ? `store<u32>(out, <u32>__asSimdUtfWordPairs(${point(x)}), 56);`
      : `store<u64>(out, __asSimdUtfWordPairs(${point(x)}), ${offset(x)});`).join("\n    ")}
  `;
}

export type SupplementaryGroup = "pair" | "pair-mixed" | "pair-interleave";

function pairedGroup(group: SupplementaryGroup): string {
  const width = group === "pair" ? 7 : 6;
  const vectors = Array.from({ length: width }, (_, index) => index * 16);
  const words = Array.from({ length: 15 - width * 2 }, (_, index) => (index + width * 2) * 8);
  const points = vectors.map(offset => "p" + offset);
  const schedule = (vector: (offset: number) => string, word: (offset: number) => string) => {
    const vectorOps = vectors.map(vector);
    const wordOps = words.map(word);
    if (group !== "pair-interleave") return [...vectorOps, ...wordOps].join("\n    ");
    return wordOps.flatMap((operation, index) => [...vectorOps.slice(index * 2, index * 2 + 2), operation]).join("\n    ");
  };
  return `
  // Preserve two original 60-byte checkpoints. The last point is only
  // lookahead, and a failed probe lets the single-window loop restart here.
  while (len - pos >= 140) {
    const ptr = src + <usize>pos;
    ${schedule(offset => `const v${offset} = v128.load(ptr, ${offset});`,
      offset => `const w${offset} = load<u64>(ptr, ${offset});`)}
    const lookahead = load<u32>(ptr, 120);
    const wordTags = ${words.map(offset => `(w${offset} ^ 0x808080f0808080f0)`).join(" | ")} | <u64>(lookahead ^ 0x808080f0);
    if ((wordTags & 0xc0c0c0f8c0c0c0f8) != 0) break;
    if (v128.any_true(${orTree(vectors.map(offset => `__asSimdUtfShape(v${offset})`))})) break;
    ${schedule(offset => `const p${offset} = __asSimdUtfCodePoints(v${offset});`,
      offset => `const p${offset} = __asSimdUtfWordPoints(w${offset});`)}
    const lastPoint = <u32>__asSimdUtfWordPoints(<u64>lookahead);
    if (((${words.map(offset => "p" + offset).join(" | ")} | <u64>lastPoint) & 0xfff00000fff00000) != 0 ||
        v128.any_true(v128.and(${orTree(points)}, i32x4.splat(0xfff00000)))) break;
    const out = dst + <usize>pos;
    ${schedule(offset => `v128.store(out, __asSimdUtfPair(p${offset}), ${offset});`,
      offset => `store<u64>(out, __asSimdUtfWordPairs(p${offset}), ${offset});`)}
    pos += 120;
  }
`;
}

const helpers = (biased: boolean, packing: SupplementaryPacking | undefined, paired: SupplementaryGroup | undefined) => `
@inline function __asSimdUtfShape(input: v128): v128 {
  return v128.xor(v128.and(input, i32x4.splat(0xc0c0c0f8)), i32x4.splat(0x808080f0));
}

@inline function __asSimdUtfCodePoints(input: v128): v128 {
  ${packing ? packedCodePoints(packing === "dot" || packing === "hybrid-dot") : `
  ${biased ? "const cp = " : "return "}v128.or(
    v128.or(i32x4.shl(v128.and(input, i32x4.splat(7)), 18),
            i32x4.shl(v128.and(input, i32x4.splat(0x3f00)), 4)),
    v128.or(v128.and(i32x4.shr_u(input, 10), i32x4.splat(0xfc0)),
            v128.and(i32x4.shr_u(input, 24), i32x4.splat(0x3f))),
  );
  ${biased ? "return i32x4.sub(cp, i32x4.splat(0x10000));" : ""}
  `}
}

@inline function __asSimdUtfPair(cp: v128): v128 {
  const biased = ${biased ? "cp" : "i32x4.sub(cp, i32x4.splat(0x10000))"};
  const high = i32x4.shr_u(biased, 10);
  const low = v128.and(i32x4.shl(biased, 16), i32x4.splat(0x03ff0000));
  return v128.or(v128.or(high, low), i32x4.splat(0xdc00d800));
}

function __asSimdUtfPrefix(src: usize, len: i32, dst: usize): i32 {
  const limit = <u64>memory.size() << 16;
  const srcEnd = <u64>src + <u32>len;
  const dstEnd = <u64>dst + (<u64>len << 1);
  if (srcEnd > limit || dstEnd > limit || (srcEnd > dst && dstEnd > src)) return 0;

  // The original loop uses this row for each of its five 12-byte steps.
  // Both tables live in linear memory. Check their live contents and keep
  // output writes away from the bytes we would otherwise read again.
  const entry = UTF8_BIG_INDEX_PTR + 2 * 0x888;
  const shuffle = SHUF_UTF8_PTR + 16 * 0xd0;
  if ((dstEnd > entry && <u64>dst < <u64>entry + 2) ||
      (dstEnd > shuffle && <u64>dst < <u64>shuffle + 16) ||
      load<u16>(entry) != 0x0cd0 ||
      load<u64>(shuffle) != 0x0405060700010203 ||
      load<u64>(shuffle, 8) != 0x0000000008090a0b) return 0;

  let pos = 0;
  ${paired ? pairedGroup(paired) : ""}
  while (len - pos >= 80) {
    const ptr = src + <usize>pos;
    ${wordGroupStart(packing) < 4 ? mixedGroup(wordGroupStart(packing)) : `
    const a = v128.load(ptr);
    const b = v128.load(ptr, 16);
    const c = v128.load(ptr, 32);
    const d = v128.load(ptr, 48);
    const tags = v128.or(v128.or(__asSimdUtfShape(a), __asSimdUtfShape(b)),
                          v128.or(__asSimdUtfShape(c), __asSimdUtfShape(d)));
    if (v128.any_true(tags)) break;
    const p = __asSimdUtfCodePoints(a);
    const q = __asSimdUtfCodePoints(b);
    const r = __asSimdUtfCodePoints(c);
    const s = __asSimdUtfCodePoints(d);
    ${biased ? validateBiased : validateCodePoints}

    const out = dst + <usize>pos;
    v128.store(out, __asSimdUtfPair(p));
    v128.store(out, __asSimdUtfPair(q), 16);
    v128.store(out, __asSimdUtfPair(r), 32);
    ${vectorTail}
    `}
    // The last word is lookahead. Keep the same boundary as the generic loop.
    pos += 60;
  }
  return pos;
}
${paired || wordGroupStart(packing) < 4 ? wordCodePoints : ""}
`;

const dispatch = `
function __asSimdUtfDispatch(): void {
  if (len >= 128 && len <= 0x3fffffff && <u64>src + 8 <= (<u64>memory.size() << 16) &&
      ((load<u64>(src) ^ 0x808080f0808080f0) & 0xc0c0c0f8c0c0c0f8) == 0) {
    pos = __asSimdUtfPrefix(src, len, dst);
    out += <usize>pos;
  }
}
`;

const ordinaryDecoder = "__asSimdUtfDecodeOrdinary";
const sampledEntry = (cold: boolean) => `
function __asSimdUtfAsciiHeading(src: usize, len: i32, dst: usize): i32 {
  const end = <u64>src + <u32>len;
  const outEnd = <u64>dst + (<u64>len << 1);
  if (outEnd > (<u64>memory.size() << 16) || (end > dst && outEnd > src)) return 0;
  let pos = 0;
  // Keep the original outer-loop checkpoints. A mixed block can change
  // both the table row and the stores before a malformed-input return.
  while (len - pos >= 80) {
    const p = src + <usize>pos;
    const a = v128.load(p), b = v128.load(p, 16);
    const c = v128.load(p, 32), d = v128.load(p, 48);
    if (!block_is_ascii(a, b, c, d)) break;
    const out = dst + (<usize>pos << 1);
    store_ascii_as_utf16le(a, out);
    store_ascii_as_utf16le(b, out + 32);
    store_ascii_as_utf16le(c, out + 64);
    store_ascii_as_utf16le(d, out + 96);
    pos += 64;
  }
  return pos;
}

${cold ? `export function utf8_to_utf16le(src: usize, len: i32, dst: usize): i32 {
  let pos = 0;
  let out = dst;` : "function __asSimdUtfDispatch(): void {"}
  if (len >= 128 && len <= 0x3fffffff &&
      <u64>src + <u32>len <= (<u64>memory.size() << 16)) {
    const first = load<u64>(src);
    if (((first ^ 0x808080f0808080f0) & 0xc0c0c0f8c0c0c0f8) == 0) {
      pos = __asSimdUtfPrefix(src, len, dst);
      out += <usize>pos;
    } else if (len >= 256 && (first & 0x8080808080808080) == 0) {
      // Sample once at entry so mixed windows keep the original dispatch.
      const sample = load<u64>(src + <usize>((len >>> 1) & ~3));
      if (((sample ^ 0x808080f0808080f0) & 0xc0c0c0f8c0c0c0f8) == 0) {
        pos = __asSimdUtfAsciiHeading(src, len, dst);
        out += <usize>pos << 1;
        if (pos && len - pos >= 128) {
          const next = load<u64>(src + <usize>pos);
          if (((next ^ 0x808080f0808080f0) & 0xc0c0c0f8c0c0c0f8) == 0) {
            const run = __asSimdUtfPrefix(src + <usize>pos, len - pos, out);
            pos += run;
            out += <usize>run;
          }
        }
      }
    }
  }
  ${cold ? `const tail = ${ordinaryDecoder}(src + <usize>pos, len - pos, out);
  return tail < 0 ? tail : <i32>((out - dst) >> 1) + tail;` : ""}
}
`;

const resume = (probe: boolean) => `
function __asSimdUtfResume(): void {
  if (${probe
    ? "((<u64>i64x2.extract_lane(b0, 0) ^ 0x808080f0808080f0) & 0xc0c0c0f8c0c0c0f8) == 0"
    : "continuationMask == 0xeeeeeeeeeeeeeeee"} && len <= 0x3fffffff && len - pos >= 128) {
    const run = __asSimdUtfPrefix(src + <usize>pos, len - pos, out);
    if (run) {
      pos += run;
      out += <usize>run;
      continue;
    }
  }
}
`;

const fixedThreeHelper = `
@inline function __asSimdUtfThree(lanes: v128): v128 {
  return v128.or(v128.and(lanes, i32x4.splat(0x7f)),
    v128.or(v128.and(i32x4.shr_u(lanes, 2), i32x4.splat(0xfc0)),
             v128.and(i32x4.shr_u(lanes, 4), i32x4.splat(0xf000))));
}
`;

function fixedThreeDispatch(reload: boolean): string {
  const groups = Array.from({ length: 5 }, (_, group) => {
    const offset = group * 12;
    const vector = offset >>> 4;
    const start = reload ? 0 : offset & 15;
    const lanes = Array.from({ length: 4 }, (_, lane) =>
      [2, 1, 0, 0].map(byte => start + 3 * lane + byte)).flat();
    const left = reload ? `v128.load(basePtr, ${offset})` : `b${vector}`;
    const right = reload ? "b0" : `b${Math.min(vector + 1, 3)}`;
    return `const __tri${group} = __asSimdUtfThree(i8x16.shuffle(${left}, ${right}, ${lanes.join(", ")}));`;
  });
  return `
function __asSimdUtfThreeDispatch(): void {
  if (continuationMask == 0x6db6db6db6db6db6 && len <= 0x3fffffff &&
      <u64>out + 40 <= (<u64>memory.size() << 16) &&
      (<u64>basePtr + 64 <= out || <u64>out + 40 <= basePtr)) {
    ${groups.join("\n")}
    v128.store(out, i16x8.narrow_i32x4_u(__tri0, __tri1));
    v128.store(out, i16x8.narrow_i32x4_u(__tri2, __tri3), 16);
    v128.store64_lane(out, i16x8.narrow_i32x4_u(__tri4, __tri4), 0, 32);
    pos += 60;
    out += 40;
    continue;
  }
}
`;
}

const threeHalvesHelper = `
@inline function __asSimdUtfThreeHalves(body: v128, lead: v128): v128 {
  // Each body halfword holds the last byte followed by the middle byte.
  // The lead byte contributes only its low nibble to the high four bits.
  return v128.or(v128.and(body, SPLAT_7F_U16),
    v128.or(v128.and(i16x8.shr_u(body, 2), i16x8.splat(0xfc0)),
             v128.and(i16x8.shl(lead, 4), i16x8.splat(-4096))));
}
`;

function threeHalvesValue(left: string, right: string, start: number, count = 8, rightStart = 16): string {
  const lane = (pair: readonly number[]) => Array.from({ length: 8 }, (_, i) =>
    pair.map(byte => {
      const position = start + 3 * (i % count) + byte;
      return position < 16 ? position : position + 16 - rightStart;
    })).flat().join(", ");
  return `__asSimdUtfThreeHalves(i8x16.shuffle(${left}, ${right}, ${lane([2, 1])}),
    i8x16.shuffle(${left}, ${right}, ${lane([0, 0])}))`;
}

const threeWordHelper = `
@inline function __asSimdUtfThreeWord(bytes: u64): u32 {
  return <u32>(((bytes & 15) << 12) | ((bytes >> 2) & 0xfc0) | ((bytes >> 16) & 0x7f) |
    ((bytes << 4) & 0xf0000000) | ((bytes >> 10) & 0x0fc00000) | ((bytes >> 24) & 0x007f0000));
}
`;

function tripletShape(vectors: string[]): string {
  return orTree(vectors.map((vector, i) => {
    const tags = Array.from({ length: 16 }, (_, byte) => (16 * i + byte) % 3 === 0);
    const mask = tags.map(lead => lead ? 0xf0 : 0xc0);
    const bits = tags.map(lead => lead ? 0xe0 : 0x80);
    return `v128.xor(v128.and(${vector}, u8x16(${mask.join(", ")})), u8x16(${bits.join(", ")}))`;
  }));
}

const storeTriplets = `
    v128.store(out, ${threeHalvesValue("b0", "b1", 0)});
    v128.store(out, ${threeHalvesValue("b1", "b2", 8)}, 16);
`;

function threeHalvesDispatch(mixed: boolean, early: boolean): string {
  const tail = mixed ? `
    store<u32>(out, __asSimdUtfThreeWord(load<u64>(basePtr, 48)), 32);
    store<u32>(out, __asSimdUtfThreeWord(load<u64>(basePtr, 54)), 36);`
    : `v128.store64_lane(out, ${threeHalvesValue("b3", "b3", 0, 4)}, 0, 32);`;
  const condition = early ?
    `(i32x4.extract_lane(b0, 0) & <i32>0xf0c0c0f0) == <i32>0xe08080e0 &&
      !v128.any_true(${tripletShape(["b0", "b1", "b2", "b3"])})` :
    "continuationMask == 0x6db6db6db6db6db6";
  return `
function __asSimdUtfThreeDispatch(): void {
  if (${condition} && len <= 0x3fffffff &&
      <u64>out + 40 <= (<u64>memory.size() << 16) &&
      (<u64>basePtr + 64 <= out || <u64>out + 40 <= basePtr)) {
    ${storeTriplets}
    ${tail}
    pos += 60;
    out += 40;
    continue;
  }
}
`;
}

const threePrefix = `
function __asSimdUtfThreePrefix(src: usize, len: i32, dst: usize): i32 {
  const srcEnd = <u64>src + <u32>len;
  const dstEnd = <u64>dst + (<u64>len << 1);
  const limit = <u64>memory.size() << 16;
  if (srcEnd > limit || dstEnd > limit || (srcEnd > dst && dstEnd > src)) return 0;
  let pos = 0;
  let out = dst;
  while (len - pos >= 80) {
    const ptr = src + <usize>pos;
    const b0 = v128.load(ptr), b1 = v128.load(ptr, 16);
    const b2 = v128.load(ptr, 32), b3 = v128.load(ptr, 48);
    if (v128.any_true(${tripletShape(["b0", "b1", "b2", "b3"])})) break;
    ${storeTriplets}
    v128.store64_lane(out, ${threeHalvesValue("b3", "b3", 0, 4)}, 0, 32);
    pos += 60;
    out += 40;
  }
  return pos;
}

function __asSimdUtfThreeDispatch(): void {
  if (pos == 0 && len >= 128 && len <= 0x3fffffff && <u64>src + 8 <= (<u64>memory.size() << 16) &&
      ((load<u64>(src) ^ 0x80e08080e08080e0) & 0xc0f0c0c0f0c0c0f0) == 0) {
    pos = __asSimdUtfThreePrefix(src, len, dst);
    out += <usize>((pos / 3) << 1);
  }
}
`;

function threeRunDispatch(): string {
  return `
function __asSimdUtfThreeDispatch(): void {
  if ((endOfCpMask & 0xffffff) == 0x924924 && pos < maxStart - 12 && len <= 0x3fffffff) {
    const input = src + <usize>pos;
    const limit = <u64>memory.size() << 16;
    // The second original twelve-byte step loads a sixteen-byte vector.
    // Preserve its possible trap and earlier writes in the original loop.
    if (<u64>input + 28 <= limit && <u64>out + 16 <= limit &&
        (<u64>input + 28 <= out || <u64>out + 16 <= input)) {
      const a = v128.load(input), b = v128.load(input, 8);
      v128.store(out, ${threeHalvesValue("a", "b", 0, 8, 8)});
      pos += 24;
      out += 16;
      endOfCpMask >>= 24;
      continue;
    }
  }
}
`;
}

export type UtfFixedWidth = "reuse" | "reload" | "three-halves" | "three-mixed" | "three-runs" | "three-early" | "three-prefix" |
  "two" | "two-mixed" | "two-window" | "two-window-mixed" | "two-window-probe";
export type ContinuationSchedule = "words" | "mixed" | "loads" | "mixed-loads" | "gate" | "load-gate" | "adaptive" |
  "pairwise" | "pairwise-mixed" | "pairwise-dot" | "pairwise-adaptive" | "pairwise-gated";

const continuationWord = `
@inline function __asSimdUtfContinuation(bytes: u64): u64 {
  // Keep bit 7 when the two tag bits are 10. The multiply packs
  // those eight independent bits into the most significant byte.
  const flags = bytes & ~(bytes << 1) & 0x8080808080808080;
  return (flags * 0x0002040810204081) >> 56;
}
`;

function wordContinuation(schedule: ContinuationSchedule): string {
  if (schedule.startsWith("pairwise")) return pairwiseContinuation(schedule);
  const vectorBlocks = schedule.startsWith("mixed") ? 2 : 0;
  const adaptive = schedule === "adaptive";
  const reload = schedule.endsWith("loads") || schedule === "load-gate" || adaptive;
  const vectorMask = (block: number) => `<u64>i8x16.bitmask(i8x16.lt_s(b${block}, SPLAT_NEG64))`;
  const mask = (block: number) => {
    if (block < vectorBlocks) return vectorMask(block);
    const word = (half: number) => adaptive && !block && !half ? "__asSimdUtfHead" : reload
      ? `load<u64>(basePtr, ${16 * block + 8 * half})`
      : `i64x2.extract_lane(b${block}, ${half})`;
    return `(__asSimdUtfContinuation(${word(0)}) | (__asSimdUtfContinuation(${word(1)}) << 8))`;
  };
  const collect = (chunk: (index: number) => string) => Array.from({ length: 4 }, (_, block) =>
    block ? `(${chunk(block)} << ${16 * block})` : chunk(block)).join(" | ");
  return continuationWord + `
function __asSimdUtfContinuationMask(): void {
  ${adaptive ? "const __asSimdUtfHead = load<u64>(basePtr);" : ""}
  const continuationMask: u64 = ${adaptive
    ? `(__asSimdUtfHead & 0x8080808080808080) == 0x8080808080808080 ? (${collect(vectorMask)}) : (${collect(mask)})`
    : collect(mask)};
}
`;
}

function pairwiseContinuation(schedule: ContinuationSchedule): string {
  const mixed = schedule === "pairwise-mixed", dot = schedule === "pairwise-dot";
  const adaptive = schedule === "pairwise-adaptive" || schedule === "pairwise-gated";
  const sparseWords = schedule === "pairwise-adaptive";
  const weights = Array.from({ length: 16 }, (_, i) => 1 << (i & (dot ? 1 : 3))).join(", ");
  const packing = dot ? "i32x4.dot_i16x8_s(pairs, i16x8(1, 4, 1, 4, 1, 4, 1, 4))" :
    "i32x4.extadd_pairwise_i16x8_u(pairs)";
  const collectWords = (start: number, len: number) => Array.from({ length: len }, (_, i) => {
    const offset = start + 8 * i;
    const word = sparseWords && !offset ? "__utfHead" : `load<u64>(basePtr, ${offset})`;
    return offset ? `(__asSimdUtfContinuation(${word}) << ${offset})` : `__asSimdUtfContinuation(${word})`;
  }).join(" | ");
  const pairwise = `
  const __utfLow = i16x8.narrow_i32x4_u(__asSimdUtfContinuationNibbles(b0), __asSimdUtfContinuationNibbles(b1));
  ${mixed ? "" : "const __utfHigh = i16x8.narrow_i32x4_u(__asSimdUtfContinuationNibbles(b2), __asSimdUtfContinuationNibbles(b3));"}
  const __utfNibbles = i8x16.narrow_i16x8_u(__utfLow, ${mixed ? "__utfLow" : "__utfHigh"});
  // Each byte holds a nibble; shifting the odd nibbles down by four
  // joins each pair in a low byte, and the shuffle collects those bytes.
  const __utfJoined = v128.or(__utfNibbles, i16x8.shr_u(__utfNibbles, 4));
  const __utfWord = <u64>i64x2.extract_lane(i8x16.shuffle(__utfJoined, __utfJoined,
    0, 2, 4, 6, 8, 10, 12, 14, 0, 0, 0, 0, 0, 0, 0, 0), 0);
`;
  const sparseMask = sparseWords ? collectWords(0, 8) : Array.from({ length: 4 }, (_, i) =>
    `(<u64>i8x16.bitmask(i8x16.lt_s(b${i}, SPLAT_NEG64)) << ${i * 16})`).join(" | ");
  return (mixed || sparseWords ? continuationWord : "") + `
@inline function __asSimdUtfContinuationNibbles(bytes: v128): v128 {
  const flags = v128.and(i8x16.lt_s(bytes, SPLAT_NEG64), u8x16(${weights}));
  const pairs = i16x8.extadd_pairwise_i8x16_u(flags);
  return ${packing};
}

function __asSimdUtfContinuationMask(): void {
  ${adaptive ? `
  ${sparseWords ? "const __utfHead = load<u64>(basePtr);" : ""}
  let continuationMask: u64;
  if (${sparseWords ? "(__utfHead & 0x8080808080808080) == 0x8080808080808080" :
    "i8x16.all_true(i8x16.lt_s(b0, i8x16.splat(0)))"}) {
    ${pairwise}
    continuationMask = __utfWord;
  } else {
    continuationMask = ${sparseMask};
  }
  ` : `
  ${pairwise}
  const continuationMask: u64 = ${mixed ? "(__utfWord & 0xffffffff) | " + collectWords(32, 4) : "__utfWord"};
  `}
}
`;
}

const sharedUtfGate = `
function __asSimdUtfSharedGate(): void {
  const __asSimdUtfMaximum = i8x16.max_u(i8x16.max_u(b0, b1), i8x16.max_u(b2, b3));
  if (!v128.any_true(v128.and(__asSimdUtfMaximum, v128.splat<u8>(0x80)))) {}
  if (v128.any_true(i8x16.sub_sat_u(__asSimdUtfMaximum, SPLAT_F4))) return -1;
}
`;

function fixedTwoDispatch(wholeWindow: boolean, mixed: boolean, probe: boolean): string {
  const head = probe
    ? "((i64x2.extract_lane(b0, 0) ^ 0x80c080c080c080c0) & 0xc0e0c0e0c0e0c0e0) == 0"
    : "(i8x16.extract_lane_u(b0, 0) & 0xe0) == 0xc0";
  const prefix = wholeWindow ? `
  if (${head}) {
    const shape = v128.splat<u16>(0x80c0);
    const tags = v128.or(v128.or(v128.xor(b0, shape), v128.xor(b1, shape)),
      v128.or(v128.xor(b2, shape), v128.xor(b3, shape)));
    // This pattern implies the original continuation mask and excludes F5+.
    const entry = UTF8_BIG_INDEX_PTR + 2 * 0xaaa;
    const shuffle = SHUF_UTF8_PTR + 16 * 63;
    const outEnd = <u64>out + 64;
    if (!v128.any_true(v128.and(tags, v128.splat<u16>(0xc0e0))) &&
        outEnd <= (<u64>memory.size() << 16) &&
        (<u64>basePtr + 64 <= out || outEnd <= basePtr) &&
        (outEnd <= entry || <u64>out >= <u64>entry + 2) &&
        (outEnd <= shuffle || <u64>out >= <u64>shuffle + 16) &&
        load<u16>(entry) == 0x0c3f &&
        load<u64>(shuffle) == 0x0607040502030001 && load<u64>(shuffle, 8) == 0x000000000a0b0809) {
  ` : `
  {
    if (continuationMask == 0xaaaaaaaaaaaaaaaa && <u64>out + 48 <= (<u64>memory.size() << 16) &&
        (<u64>basePtr + 64 <= out || <u64>out + 48 <= basePtr)) {
  `;
  const third = mixed ? `
      store<u64>(out, __asSimdUtfTwoWords(i64x2.extract_lane(b2, 0)), 32);
      store<u64>(out, __asSimdUtfTwoWords(i64x2.extract_lane(b2, 1)), 40);
  ` : "v128.store(out, __asSimdUtfTwo(b2), 32);";
  // The generic tail uses table row 63. Its last two lanes are scratch,
  // both formed from the lead byte at offset 48. Keep those writes as well.
  const finish = wholeWindow ? `
      const tail = i8x16.shuffle(b3, b3, 1, 0, 3, 2, 5, 4, 7, 6, 9, 8, 11, 10, 0, 0, 0, 0);
      v128.store(out, __asSimdUtfTwoSwapped(tail), 48);
      pos += 60;
      out += 60;
      continue;
  ` : `
      pos += 48;
      out += 48;
      endOfCpMask >>= 48;
  `;
  return `
@inline function __asSimdUtfTwoSwapped(bytes: v128): v128 {
  return v128.or(v128.and(bytes, i16x8.splat(0x7f)),
    v128.and(i16x8.shr_u(bytes, 2), i16x8.splat(0x7c0)));
}

@inline function __asSimdUtfTwo(bytes: v128): v128 {
  return __asSimdUtfTwoSwapped(i8x16.shuffle(bytes, bytes, 1, 0, 3, 2, 5, 4, 7, 6, 9, 8, 11, 10, 13, 12, 15, 14));
}

@inline function __asSimdUtfTwoWords(bytes: u64): u64 {
  return ((bytes << 6) & 0x07c007c007c007c0) | ((bytes >> 8) & 0x003f003f003f003f);
}

function __asSimdUtfTwoDispatch(): void {
  ${prefix}
      v128.store(out, __asSimdUtfTwo(b0));
      v128.store(out, __asSimdUtfTwo(b1), 16);
      ${third}
      ${finish}
    }
  }
}
`;
}

/** Specialize recognized UTF conversions at entry or at an existing loop boundary. */
export function scheduleSupplementaryUtf(
  parser: Parser,
  placement: "entry" | "sampled" | "sampled-cold" | "reentry" | "adaptive" | "fused" | "probe" | "off" = "entry",
  fixedWidth?: UtfFixedWidth,
  packing?: SupplementaryPacking,
  continuation?: ContinuationSchedule,
  encode?: UtfEncodeSchedule,
  paired?: SupplementaryGroup,
  bmpEncode?: UtfBmpSchedule,
  encodeMasks?: "expose" | "fused",
  bmpSingle = true,
  decodeDispatch?: UtfDecodeDispatch,
  encodeProbes?: UtfEncodeProbes,
  twoByteEncode?: UtfTwoByteEncode,
  bmpStores?: string,
  encodeLengths?: UtfEncodeLengths,
  onMatched?: (ownerPath: string) => void,
): boolean {
  const byPath = new Map(parser.sources.map(source => [source.internalPath, source]));
  let owner: Source | undefined;
  for (const source of parser.sources) {
    if (!source.statements.some(stmt =>
          stmt instanceof FunctionDeclaration && stmt.name.text === "utf8_to_utf16le") ||
        !pinnedSource(source, "utf8")) continue;
    if (["common", "tables"].every(name => {
      const imported = source.statements.find(stmt =>
        stmt instanceof ImportStatement && stmt.path.value === `./${name}`) as ImportStatement | undefined;
      const dependency = byPath.get(imported?.internalPath ?? "");
      return !!dependency && pinnedSource(dependency, name);
    })) {
      owner = source;
      break;
    }
  }
  if (!owner) return false;
  onMatched?.(owner.internalPath);
  const vectorSample = encode === "entry-sampled-vector";
  const sampled = encode === "entry-sampled" || vectorSample;
  const encoded = encode !== undefined &&
    scheduleUtfSupplementaryEncode(parser, owner, sampled ? "entry-wrap" : encode, vectorSample);
  const bmp = bmpEncode !== undefined && scheduleUtfBmpEncode(parser, owner, bmpEncode, bmpSingle, bmpStores);
  const masks = encodeMasks !== undefined && scheduleUtfEncodeMasks(parser, owner, encodeMasks === "expose");
  const lengths = encodeLengths !== undefined && scheduleUtfEncodeLengths(parser, owner, encodeLengths);
  const probes = encodeProbes !== undefined && scheduleUtfEncodeProbes(parser, owner, encodeProbes);
  const wrappedPrefix = twoByteEncode === "prefix" || twoByteEncode === "prefix-mixed" ||
    twoByteEncode === "public" || twoByteEncode === "public-mixed";
  const shortEncode = twoByteEncode !== undefined && !wrappedPrefix &&
    scheduleUtfTwoByteEncode(parser, owner, twoByteEncode);
  if (sampled && encoded) scheduleUtfSampledEncoder(parser, owner);
  const prefix = wrappedPrefix && scheduleUtfTwoByteEncode(parser, owner, twoByteEncode);
  if (bmp && bmpEncode !== "single" &&
      (bmpStores === "cold-tile" || bmpStores === "cold-overlap" || bmpStores === "public-overlap" ||
        bmpStores === "public-entry" || bmpStores === "public-tail" || bmpStores === "public-tail-isolated"))
    wrapUtfBmpPrefix(parser, owner, bmpStores === "public-tail-isolated" ? "isolated-tail" : bmpStores === "public-tail" ? "tail" :
      bmpStores === "public-entry" ? "entry" : bmpStores === "public-overlap" ? "fallback" : undefined);
  if (placement === "off" && !fixedWidth && !continuation) {
    const pairedDecode = decodeDispatch !== undefined && scheduleUtfDecodeDispatch(parser, owner, decodeDispatch);
    return pairedDecode || bmp || encoded || masks || lengths || probes || shortEncode || prefix;
  }
  const decoder = owner.statements.find(
    stmt => stmt instanceof FunctionDeclaration && stmt.name.text === "utf8_to_utf16le",
  );
  if (!(decoder instanceof FunctionDeclaration) || !(decoder.body instanceof BlockStatement))
    return false;

  const loop = decoder.body.statements[5];
  if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement))
    return false;
  const loopStatements = loop.body.statements;
  const mask = loopStatements.findIndex(stmt =>
    stmt instanceof VariableStatement &&
      stmt.declarations.some(declaration => declaration.name.text === "continuationMask"));
  if (mask < 0) return false;
  const words = continuation !== undefined && continuation !== "gate";
  const continuationHelpers = words ? (continuation === "pairwise-mixed" || continuation === "pairwise-adaptive" ? 2 : 1) : 0;
  const gate = continuation === "gate" || continuation === "load-gate";
  const earlyResume = placement === "probe";
  const firstComparison = continuation || earlyResume ? loopStatements.findIndex(stmt =>
    stmt instanceof VariableStatement && stmt.declarations.some(declaration => declaration.name.text === "cont0")) : -1;
  if ((continuation || earlyResume) && firstComparison < 0) return false;
  const ascii = loopStatements[5];
  const firstGuard = loopStatements[6];
  const lastGuard = loopStatements[firstComparison - 1];
  if (gate && (!(ascii instanceof IfStatement) || !(lastGuard instanceof IfStatement))) return false;
  const two = fixedWidth?.startsWith("two");
  const threeRuns = fixedWidth === "three-runs";
  const earlyThree = fixedWidth === "three-early";
  const tripletPrefix = fixedWidth === "three-prefix";
  const inner = loopStatements.at(-1);
  if (threeRuns && (!(inner instanceof WhileStatement) || !(inner.body instanceof BlockStatement))) return false;
  const wholeWindow = fixedWidth?.startsWith("two-window") ?? false;
  const fixedAt = earlyThree ? 6 : two ? (wholeWindow ? 6 : loopStatements.length - 1) : mask + 1;
  if (two && (wholeWindow
      ? !(loopStatements[fixedAt - 1] instanceof IfStatement)
      : !(loopStatements[fixedAt] instanceof WhileStatement))) return false;

  const coldEntry = placement === "sampled-cold";
  const sampledEntryEnabled = placement === "sampled" || coldEntry;
  const entry = placement === "entry" || placement === "adaptive" || sampledEntryEnabled;
  const reentry = placement !== "entry" && placement !== "off" && !sampledEntryEnabled;
  const supplementary = entry || reentry;
  const helperCount = (paired || wordGroupStart(packing) < 4 ? 6 : 4) + Number(sampledEntryEnabled);
  const supplementaryCount = supplementary ? helperCount + Number(entry) + Number(reentry) : 0;
  const fixedHelpers = fixedWidth ? (two ? 3 : fixedWidth === "three-mixed" || tripletPrefix ? 2 : 1) : 0;
  const fixedSource = !fixedWidth ? "" : two
    ? fixedTwoDispatch(wholeWindow, fixedWidth.endsWith("-mixed"), fixedWidth.endsWith("-probe"))
    : threeRuns ? threeHalvesHelper + threeRunDispatch()
    : tripletPrefix ? threeHalvesHelper + threePrefix
    : fixedWidth === "three-halves" || fixedWidth === "three-mixed" || earlyThree
      ? threeHalvesHelper + (fixedWidth === "three-mixed" ? threeWordHelper : "") +
        threeHalvesDispatch(fixedWidth === "three-mixed", earlyThree)
      : fixedThreeHelper + fixedThreeDispatch(fixedWidth === "reload");
  const source = new Source(SourceKind.User, owner.normalizedPath,
    (supplementary ? helpers(placement === "fused" || packing !== undefined, packing, paired) : "") +
    (sampledEntryEnabled ? sampledEntry(coldEntry) : entry ? dispatch : "") + (reentry ? resume(earlyResume) : "") +
    fixedSource + (words ? wordContinuation(continuation) : "") + (gate ? sharedUtfGate : ""));
  const tokenizer = new Tokenizer(source);
  const previous = parser.currentSource;
  const declarations: FunctionDeclaration[] = [];
  parser.currentSource = owner;
  try {
    const declarationCount = supplementaryCount + fixedHelpers + Number(!!fixedWidth) +
      continuationHelpers + Number(words) + Number(gate);
    for (let i = 0; i < declarationCount; i++) {
      const declaration = parser.parseTopLevelStatement(tokenizer);
      if (!(declaration instanceof FunctionDeclaration)) return false;
      declarations.push(declaration);
    }
  } finally {
    parser.currentSource = previous;
  }
  const entryBody = entry ? declarations[helperCount]?.body : undefined;
  const resumeBody = reentry ? declarations[helperCount + Number(entry)]?.body : undefined;
  const fixedBody = fixedWidth ? declarations[supplementaryCount + fixedHelpers]?.body : undefined;
  const continuationBody = words ? declarations.at(gate ? -2 : -1)?.body : undefined;
  const gateBody = gate ? declarations.at(-1)?.body : undefined;
  const [maximum, clean, invalid] = gateBody instanceof BlockStatement ? gateBody.statements : [];
  if ((entry && !(entryBody instanceof BlockStatement)) ||
      (reentry && !(resumeBody instanceof BlockStatement)) ||
      (fixedWidth && !(fixedBody instanceof BlockStatement)) ||
      (words && !(continuationBody instanceof BlockStatement)) ||
      (gate && (!(maximum instanceof VariableStatement) || !(clean instanceof IfStatement) || !(invalid instanceof IfStatement)))) return false;
  if (entryBody instanceof BlockStatement && !coldEntry)
    decoder.body.statements.splice(4, 0, ...entryBody.statements);
  let maskDelta = 0;
  if (words && continuationBody instanceof BlockStatement) {
    const count = mask - firstComparison + 1;
    loopStatements.splice(firstComparison, count, ...continuationBody.statements);
    maskDelta = continuationBody.statements.length - count;
    const start = declarations.length - 1 - Number(gate) - continuationHelpers;
    owner.statements.push(...declarations.slice(start, start + continuationHelpers));
  }
  if (resumeBody instanceof BlockStatement) {
    // Keep the original malformed-byte gate ahead of the speculative prefix.
    const resumeAt = earlyResume ? firstComparison : mask + maskDelta + 1;
    loopStatements.splice(resumeAt, 0, ...resumeBody.statements);
  }
  if (fixedBody instanceof BlockStatement) {
    const afterResume = earlyResume ? fixedAt >= firstComparison : two && !wholeWindow;
    const inserted = afterResume && resumeBody instanceof BlockStatement ? resumeBody.statements.length : 0;
    const delta = fixedAt >= firstComparison ? maskDelta : 0;
    if (tripletPrefix) decoder.body.statements.splice(decoder.body.statements.indexOf(loop), 0, ...fixedBody.statements);
    else if (threeRuns && inner instanceof WhileStatement && inner.body instanceof BlockStatement)
      inner.body.statements.unshift(...fixedBody.statements);
    else loopStatements.splice(fixedAt + delta + inserted, 0, ...fixedBody.statements);
    owner.statements.push(...declarations.slice(supplementaryCount, supplementaryCount + fixedHelpers));
  }
  if (gate && ascii instanceof IfStatement && clean instanceof IfStatement) {
    const start = loopStatements.indexOf(firstGuard);
    loopStatements.splice(start, loopStatements.indexOf(lastGuard) - start + 1, invalid);
    ascii.condition = clean.condition;
    loopStatements.splice(loopStatements.indexOf(ascii), 0, maximum);
  }
  if (supplementary) owner.statements.push(...declarations.slice(0, helperCount));
  if (decodeDispatch !== undefined) scheduleUtfDecodeDispatch(parser, owner, decodeDispatch);
  if (coldEntry) {
    decoder.name = Node.createIdentifierExpression(ordinaryDecoder, decoder.name.range);
    decoder.flags &= ~CommonFlags.Export;
    owner.statements.push(declarations[helperCount]);
  }
  return true;
}
