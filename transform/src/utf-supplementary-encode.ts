import {
  ASTBuilder, BlockStatement, CallExpression, CommonFlags, FunctionDeclaration, IdentifierExpression, IfStatement,
  NamespaceDeclaration, Node, Parser, ReturnStatement, Source, SourceKind, Tokenizer, VariableStatement, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import b from "assemblyscript/binaryen";
import { scheduleUtfTwoBytePack } from "./utf-two-byte-pack.js";
import { preserveFunctions } from "./no-inline.js";
import { walk } from "./source-tree.js";

const leadingHelper = "__asSimdEncodeLeadingSurrogates";
const surrogateHelper = "__asSimdEncodeSurrogateBranch";
const ordinaryEncoder = "__asSimdEncodeOrdinaryUtf16";
const denseEncoder = "__asSimdEncodeDenseUtf16";
const prefixFallback = "__asSimdEncodeAfterTwoBytePrefix";
const prefixRun = "__asSimdRunTwoBytePrefix";
const publicPrefix = "__asSimdEncodePublicTwoBytePrefix";
const bmpFallback = "__asSimdEncodeAfterBmpPrefix";
const publicBmpProbe = "__asSimdProbePublicBmpPrefix";
const publicBmpFallback = "__asSimdEncodeUnsafeAfterBmpPrefix";
const publicBmpTail = "__asSimdBmpBeforeScalarEncode";
const publicBmpRun = "__asSimdBmpRunPublic";
const encoderName = "utf16le_to_utf8";

/** Keep the cold loop out of the ordinary encoder, including during final emission. */
export function preserveUtfLeadingHelper(module: b.Module): void {
  preserveFunctions(module, [leadingHelper, ordinaryEncoder, surrogateHelper, denseEncoder,
    prefixFallback, prefixRun, bmpFallback, publicBmpProbe, publicBmpTail, publicBmpRun]
    .map(name => "~lib/utf-as/assembly/utf/utf8/" + name));
  preserveFunctions(module, ["~lib/utf-as/assembly/utf/utf8/UTF8." + publicBmpFallback]);
}

const points = `
  const hi = v128.and(input, i32x4.splat(0x3ff));
  const lo = v128.and(v128.shr<u32>(input, 16), i32x4.splat(0x3ff));
  const cp = i32x4.add(v128.or(v128.shl<u32>(hi, 10), lo), i32x4.splat(0x10000));
  const first = v128.shr<u32>(cp, 18);
  const second = v128.and(v128.shr<u32>(cp, 4), i32x4.splat(0x00003f00));
  const third = v128.and(v128.shl<u32>(cp, 10), i32x4.splat(0x003f0000));
  const fourth = v128.and(v128.shl<u32>(cp, 24), i32x4.splat(0x3f000000));
  return v128.or(v128.or(v128.or(first, second), v128.or(third, fourth)), i32x4.splat(0x808080f0));
`;

const direct = `
  // Adding 64 to the high surrogate's payload accounts for the U+10000 bias.
  // The 0xd800 tag leaves bit 10 clear, so it does not obscure carry into that bit.
  const biased = i32x4.add(input, i32x4.splat(0x40));
  const first = v128.and(v128.shr<u32>(biased, 8), i32x4.splat(0x7));
  const second = v128.and(v128.shl<u32>(biased, 6), i32x4.splat(0x00003f00));
  // Byte three combines the last two bits of the high surrogate and the first four of the low.
  const thirdHi = v128.and(v128.shl<u32>(input, 20), i32x4.splat(0x00300000));
  const thirdLo = v128.and(v128.shr<u32>(input, 6), i32x4.splat(0x000f0000));
  const fourth = v128.and(v128.shl<u32>(input, 8), i32x4.splat(0x3f000000));
  return v128.or(v128.or(v128.or(first, second), v128.or(thirdHi, v128.or(thirdLo, fourth))),
    i32x4.splat(0x808080f0));
`;

const wordPack = `
@inline function __asSimdEncodeTwoSurrogates(input: u64): u64 {
  // Both lanes are validated surrogate pairs. Biasing each high surrogate
  // cannot carry out of its 32-bit lane into the next pair.
  const biased = input + 0x0000004000000040;
  const first = (biased >> 8) & 0x0000000700000007;
  const second = (biased << 6) & 0x00003f0000003f00;
  const thirdHi = (input << 20) & 0x0030000000300000;
  const thirdLo = (input >> 6) & 0x000f0000000f0000;
  const fourth = (input << 8) & 0x3f0000003f000000;
  return first | second | thirdHi | thirdLo | fourth | 0x808080f0808080f0;
}
`;

const wordPackMultiply = `
@inline function __asSimdEncodeTwoSurrogates(input: u64): u64 {
  // A multiply by 1 + 2^14 duplicates each payload at two bit offsets.
  // The high payload is at most 11 bits after adding the U+10000 bias.
  const high = (input + 0x0000004000000040) & 0x000007ff000007ff;
  // Shift the low payload before multiplying so its selected fields stay
  // within the word even for the second surrogate pair.
  const low = (input >> 6) & 0x000ffc00000ffc00;
  const firstTwo = ((high * 0x4001) >> 8) & 0x00003f0700003f07;
  const lastTwo = (low * 0x4001) & 0x3f0f00003f0f0000;
  // The masks discard copies that straddle a 32-bit lane boundary.
  const thirdHi = (input << 20) & 0x0030000000300000;
  return firstTwo | lastTwo | thirdHi | 0x808080f0808080f0;
}
`;

export type UtfEncodeSchedule =
  "direct" | "points" | "entry" | "entry-split" | "entry-mixed" | "entry-wrap" |
  "entry-resume" | "entry-resume-call" | "entry-sampled" | "entry-sampled-vector" | "hybrid" | "hybrid-mul";
export type UtfEncodeProbes = "lazy" | "reuse";
export type UtfEncodeLengths = "popcount" | "packed";
export type UtfTwoByteEncode = "fields" | "entry" | "resume" | "compact" | "prefix" | "prefix-mixed" | "public" | "public-mixed";

function run(atEntry: boolean, mixed: boolean): string {
  const group = mixed ? `
        const highLo = load<u64>(src + (<usize>i << 1), 16);
        const highHi = load<u64>(src + (<usize>i << 1), 24);
        const wordMismatch = ((highLo ^ 0xdc00d800dc00d800) | (highHi ^ 0xdc00d800dc00d800)) & 0xfc00fc00fc00fc00;
        const vectorMismatch = v128.and(v128.xor(low, i32x4.splat(0xdc00d800)), i32x4.splat(0xfc00fc00));
        if (<u32>(wordMismatch != 0) | <u32>v128.any_true(vectorMismatch)) break;
        v128.store(out, __asSimdEncodeFourSurrogates(low));
        store<u64>(out, __asSimdEncodeTwoSurrogates(highLo), 16);
        store<u64>(out, __asSimdEncodeTwoSurrogates(highHi), 24);
  ` : `
        const high = v128.load(src + (<usize>i << 1), 16);
        const expected = i32x4.splat(0xdc00d800);
        const mismatch = v128.or(v128.xor(low, expected), v128.xor(high, expected));
        if (v128.any_true(v128.and(mismatch, i32x4.splat(0xfc00fc00)))) break;
        v128.store(out, __asSimdEncodeFourSurrogates(low));
        v128.store(out, __asSimdEncodeFourSurrogates(high), 16);
  `;
  return `
    const srcEnd = <u64>src + <u64>len * 2;
    const dstEnd = <u64>dst + <u64>len * 3;
    const limit = <u64>memory.size() << 16;
    // Preserve the order of accesses for overlaps and potentially trapping calls.
    if (srcEnd <= limit && dstEnd <= limit && (srcEnd <= <u64>dst || dstEnd <= <u64>src)) {
      ${atEntry ? "" : "const start = i;"}
      let low = ${atEntry ? "v128.load(src)" : "inv"};
      while (true) {
${group}
        i += batch;
        out += 32;
        if (len - i < remaining) break;
        low = v128.load(src + (<usize>i << 1));
      }
      ${atEntry ? "" : "if (i != start) continue;"}
    }
`;
}

const inlineDispatch = (mixed: boolean) => `
function __asSimdEncodeDispatch(): void {
  // Keep every pair inside the original vector loop, which can read ahead.
  const batch = 16;
  const remaining = batch + 16 + SAFE_MARGIN - 2;
  if (surrBits == 0xffff && len - i >= remaining) {
${run(false, mixed)}
  }
}
`;

const leadingRun = (mixed: boolean) => `
function ${leadingHelper}(src: usize, len: i32, dst: usize, remaining: i32): i32 {
  const batch = 16;
  let i = 0;
  let out = dst;
${run(true, mixed)}
  return i;
}
`;

// The outer probe leaves the ordinary loop's initial cursors untouched.
// A successful packed prefix ends at a complete surrogate pair boundary.
const wrappedEntry = `
export function ${encoderName}(src: usize, len: i32, dst: usize): i32 {
  const remaining = 42;
  // Bound the total by i32.MAX_VALUE so a negative continuation result
  // always represents malformed input, even near the memory32 limit.
  if (len >= remaining && len <= 0x2aaaaaaa &&
      (load<u64>(src) & 0xfc00fc00fc00fc00) == 0xdc00d800dc00d800) {
    const units = ${leadingHelper}(src, len, dst, remaining);
    if (units != 0) {
      const bytes = units << 1;
      const tail = ${ordinaryEncoder}(src + <usize>bytes, len - units, dst + <usize>bytes);
      return tail < 0 ? -1 : bytes + tail;
    }
  }
  return ${ordinaryEncoder}(src, len, dst);
}
`;

const resumeDispatch = `
function __asSimdResumeSurrogates(): void {
  const remaining = 16 + 16 + SAFE_MARGIN - 2;
  if (surrBits == 0xffff && len - i >= remaining) {
    const units = ${leadingHelper}(src + (<usize>i << 1), len - i, out, remaining);
    if (units != 0) {
      i += units;
      out += <usize>units << 1;
      continue;
    }
  }
}
`;

const sampledEntry = `
@inline function __asSimdSurrogateSample(src: usize): bool {
  const mask: u64 = 0xfc00fc00fc00fc00;
  const tags = load<u64>(src) & mask;
  // The sample may begin on either side of a surrogate pair.
  return (tags == 0xdc00d800dc00d800 || tags == 0xd800dc00d800dc00) &&
    (load<u64>(src, 8) & mask) == tags;
}

@inline function __asSimdEncodeSampledSuffix(src: usize, len: i32, dst: usize): i32 {
  // A failed bounds check leaves all reads and partial writes to the
  // ordinary encoder. A positive sample selects a validating loop.
  if (len >= 1024 && <u64>src + <u64>len * 2 <= <u64>memory.size() << 16 &&
      (__asSimdSurrogateSample(src + (<usize>(len - 8) << 1)) ||
       __asSimdSurrogateSample(src + <usize>(len & ~1)))) {
    return ${denseEncoder}(src, len, dst);
  }
  return ${ordinaryEncoder}(src, len, dst);
}
${wrappedEntry.replaceAll(ordinaryEncoder, "__asSimdEncodeSampledSuffix")}
`;

// Return both cursor advances in one GP result, leaving the complete
// surrogate path out of the ordinary loop's native code.
const coldResumeDispatch = `
function ${surrogateHelper}(src: usize, len: i32, i: i32, out: usize, surrBits: i32, remaining: i32): u64 {
  const start = src + (<usize>i << 1);
  if (surrBits == 0xffff && len - i >= remaining) {
    const units = ${leadingHelper}(start, len - i, out, remaining);
    if (units != 0) return (<u64>units << 32) | <u64>(units << 1);
  }

  // This is the original surrogate branch, including its prefix write
  // before a malformed pair and its signed length test.
  const firstSurr = ctz<i32>(<u32>surrBits) >> 1;
  let prefix: i32 = 0;
  if (firstSurr > 0) {
    prefix = scalar_encode(start, firstSurr, out);
    if (prefix < 0) return u64.MAX_VALUE;
    i += firstSurr;
  }
  if (i + 2 > len) return u64.MAX_VALUE;
  const count = scalar_encode(src + (<usize>i << 1), 2, out + <usize>prefix);
  if (count < 0) return u64.MAX_VALUE;
  return (<u64>(firstSurr + 2) << 32) | <u64>(prefix + count);
}

function __asSimdResumeSurrogates(): void {
  const advances = ${surrogateHelper}(src, len, i, out, surrBits, 16 + 16 + SAFE_MARGIN - 2);
  if (advances == u64.MAX_VALUE) return -1;
  i += <i32>(advances >> 32);
  out += <usize>advances;
  continue;
}
`;

const entryDispatch = (split: boolean, mixed: boolean) => `
${split ? leadingRun(mixed) : ""}
function __asSimdEncodeDispatch(): void {
  const batch = 16;
  const remaining = batch + 16 + SAFE_MARGIN - 2;
  // At this length the original loop's first action is to load 16 bytes.
  // A word test rejects ordinary text before entering the checked SIMD loop.
  if (len >= remaining && (load<u64>(src) & 0xfc00fc00fc00fc00) == 0xdc00d800dc00d800) {
${split ? `
    i = ${leadingHelper}(src, len, dst, remaining);
    out += <usize>i << 1;
` : run(true, false)}
  }
}
`;

function mixedPacking(packing: UtfEncodeSchedule): boolean {
  return packing === "hybrid" || packing === "hybrid-mul" || packing === "entry-mixed" ||
    packing === "entry-wrap" || packing.startsWith("entry-resume");
}

function utfEncoder(owner: Source): FunctionDeclaration | undefined {
  return owner.statements.find((stmt): stmt is FunctionDeclaration =>
    stmt instanceof FunctionDeclaration && stmt.name.text === ordinaryEncoder) ??
    owner.statements.find((stmt): stmt is FunctionDeclaration =>
      stmt instanceof FunctionDeclaration && stmt.name.text === encoderName);
}

function sourceText(packing: UtfEncodeSchedule, mixed: boolean): string {
  const entry = packing.startsWith("entry");
  return `
@inline function __asSimdEncodeFourSurrogates(input: v128): v128 {
${packing === "direct" || packing === "entry-wrap" || mixed ? direct : points}
}
${mixed ? (packing !== "hybrid" ? wordPackMultiply : wordPack) : ""}
${packing.startsWith("entry-resume") ? leadingRun(true) + wrappedEntry +
  (packing === "entry-resume-call" ? coldResumeDispatch : resumeDispatch) :
  packing === "entry-wrap" ? leadingRun(mixed) + wrappedEntry :
  entry ? entryDispatch(packing !== "entry", mixed) : inlineDispatch(mixed)}
`;
}

/** Schedule runs inside the fingerprinted utf-as encoder. */
export function scheduleUtfSupplementaryEncode(
  parser: Parser, owner: Source, packing: UtfEncodeSchedule, vectorOnly = false,
): boolean {
  const encoder = utfEncoder(owner);
  if (!(encoder instanceof FunctionDeclaration) || !(encoder.body instanceof BlockStatement)) return false;
  const loop = encoder.body.statements[5];
  if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement)) return false;
  const surrogates = loop.body.statements[9];
  if (!(surrogates instanceof IfStatement) || !(surrogates.ifTrue instanceof BlockStatement)) return false;

  const mixed = !vectorOnly && mixedPacking(packing);
  const source = new Source(SourceKind.User, owner.normalizedPath, sourceText(packing, mixed));
  const tokenizer = new Tokenizer(source);
  const entry = packing.startsWith("entry");
  const previous = parser.currentSource;
  parser.currentSource = owner;
  try {
    const pack = parser.parseTopLevelStatement(tokenizer);
    const word = mixed ? parser.parseTopLevelStatement(tokenizer) : undefined;
    const leading = entry && packing !== "entry" ? parser.parseTopLevelStatement(tokenizer) : undefined;
    const dispatch = parser.parseTopLevelStatement(tokenizer);
    const cold = packing === "entry-resume-call" ? parser.parseTopLevelStatement(tokenizer) : undefined;
    const resume = packing.startsWith("entry-resume") ? parser.parseTopLevelStatement(tokenizer) : undefined;
    if (!(pack instanceof FunctionDeclaration) || !(dispatch instanceof FunctionDeclaration) ||
        !(dispatch.body instanceof BlockStatement) || (mixed && !(word instanceof FunctionDeclaration)) ||
        (packing === "entry-resume-call" && !(cold instanceof FunctionDeclaration)) ||
        (packing.startsWith("entry-resume") && !(resume instanceof FunctionDeclaration && resume.body instanceof BlockStatement)))
      return false;
    owner.statements.push(pack);
    if (word instanceof FunctionDeclaration) owner.statements.push(word);
    if (leading instanceof FunctionDeclaration) owner.statements.push(leading);
    if (packing === "entry-wrap" || packing.startsWith("entry-resume")) {
      encoder.name = Node.createIdentifierExpression(ordinaryEncoder, encoder.name.range);
      encoder.flags &= ~CommonFlags.Export;
      owner.statements.push(dispatch);
      if (cold instanceof FunctionDeclaration && resume instanceof FunctionDeclaration && resume.body instanceof BlockStatement) {
        owner.statements.push(cold);
        surrogates.ifTrue.statements = resume.body.statements;
      } else if (resume instanceof FunctionDeclaration && resume.body instanceof BlockStatement)
        surrogates.ifTrue.statements.unshift(...resume.body.statements);
    } else if (entry) encoder.body.statements.splice(5, 0, ...dispatch.body.statements);
    else surrogates.ifTrue.statements.unshift(...dispatch.body.statements);
    return true;
  } finally {
    parser.currentSource = previous;
  }
}

/** Clone the fingerprinted encoder after its BMP and mask rewrites. A cold
 * dispatch can then select surrogate reentry without changing its hot loop. */
export function scheduleUtfSampledEncoder(parser: Parser, owner: Source): boolean {
  const ordinary = utfEncoder(owner);
  const wrapper = owner.statements.find(stmt =>
    stmt instanceof FunctionDeclaration && stmt.name.text === encoderName);
  if (!ordinary || ordinary.name.text !== ordinaryEncoder || !(wrapper instanceof FunctionDeclaration)) return false;
  const source = new Source(SourceKind.User, owner.normalizedPath,
    ASTBuilder.build(ordinary) + "\n" + resumeDispatch + sampledEntry);
  const tokenizer = new Tokenizer(source);
  const previous = parser.currentSource;
  parser.currentSource = owner;
  try {
    const dense = parser.parseTopLevelStatement(tokenizer);
    const resume = parser.parseTopLevelStatement(tokenizer);
    const sample = parser.parseTopLevelStatement(tokenizer);
    const suffix = parser.parseTopLevelStatement(tokenizer);
    const entry = parser.parseTopLevelStatement(tokenizer);
    if (!(dense instanceof FunctionDeclaration) || !(dense.body instanceof BlockStatement) ||
        !(resume instanceof FunctionDeclaration) || !(resume.body instanceof BlockStatement) ||
        !(sample instanceof FunctionDeclaration) || !(suffix instanceof FunctionDeclaration) ||
        !(entry instanceof FunctionDeclaration) || !entry.body) return false;

    const loop = dense.body.statements.find(stmt => stmt instanceof WhileStatement);
    if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement)) return false;
    const declaresMask = (stmt: Node | undefined) => stmt instanceof VariableStatement &&
      stmt.declarations.some(decl => decl.name.text === "surrBits");
    const statements = loop.body.statements;
    const mask = statements.findIndex(declaresMask);
    // The lazy mask schedule declares surrBits inside the branch.
    const guard = mask >= 0 ? statements[mask + 1] : statements.find(stmt =>
      stmt instanceof IfStatement && stmt.ifTrue instanceof BlockStatement && declaresMask(stmt.ifTrue.statements[0]));
    if (!(guard instanceof IfStatement) || !(guard.ifTrue instanceof BlockStatement)) return false;
    guard.ifTrue.statements.splice(mask < 0 ? 1 : 0, 0, ...resume.body.statements);
    dense.name = Node.createIdentifierExpression(denseEncoder, dense.name.range);
    owner.statements.push(dense, sample, suffix);
    wrapper.body = entry.body;
    return true;
  } finally {
    parser.currentSource = previous;
  }
}

export type UtfBmpSchedule = "single" | "pair" | "quad";

/** Pack homogeneous three-byte BMP lanes before the generic table packing. */
export function scheduleUtfBmpEncode(parser: Parser, owner: Source, schedule: UtfBmpSchedule, single: boolean, storeSetting?: string): boolean {
  const encoder = utfEncoder(owner);
  if (!(encoder instanceof FunctionDeclaration) || !(encoder.body instanceof BlockStatement)) return false;
  const loop = encoder.body.statements.find(stmt => stmt instanceof WhileStatement);
  if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement)) return false;
  const statements = loop.body.statements;
  const variable = (name: string) => statements.findIndex(stmt =>
    stmt instanceof VariableStatement && stmt.declarations.some(decl => decl.name.text === name));
  const generic = variable("t0");
  const mask = variable("mask");
  if (generic < 0 || mask <= generic || !(statements[mask + 1] instanceof IfStatement)) return false;
  // Select the lead byte, middle byte and tail byte from the two vectors.
  // Odd bytes of tail are zero, as are the original store's scratch bytes.
  const shuffle = (first: number) =>
    [0, 1, 2, 3].flatMap(i => [2 * (first + i), 2 * (first + i) + 1, 16 + 2 * (first + i)])
      .concat([17, 17, 17, 17]).join(", ");
  const vectors = schedule === "quad" ? 4 : 2;
  const resume = storeSetting === "tile-resume" && schedule !== "single";
  const cold = storeSetting === "cold-tile" || storeSetting === "cold-overlap";
  const exact = resume || storeSetting === "cold-tile" ? "tile" :
    storeSetting === "split" || storeSetting === "tile" ? storeSetting : undefined;
  const batch = vectors * 8;
  const group = Array.from({ length: vectors }, (_, i) => i);
  const combine = (terms: string[]): string =>
    terms.length === 1 ? terms[0] : `v128.or(${combine(terms.slice(0, terms.length / 2))}, ${combine(terms.slice(terms.length / 2))})`;
  const run = `
function __asSimdBmpRun(src: usize, len: i32, dst: usize, margin: i32${resume ? ", probe: bool" : ""}): i32 {
  // Keep the original main loop's lookahead and padded store footprint.
  const remaining = 16 + margin + ${batch - 8};
  if (len < remaining) return 0;
  const srcEnd = <u64>src + <u64>len * 2;
  const dstEnd = <u64>dst + <u64>len * 3;
  const limit = <u64>memory.size() << 16;
  if (srcEnd > limit || dstEnd > limit || (srcEnd > <u64>dst && dstEnd > <u64>src)) return 0;
  ${resume ? `
  if (probe) {
    if (len < remaining + 16) return 0;
    const tags = load<u64>(src, 32) & 0xf800f800f800f800;
    const surrogate = tags ^ 0xd800d800d800d800;
    const ones: u64 = 0x0001000100010001;
    if ((((tags - ones) & ~tags) | ((surrogate - ones) & ~surrogate)) & 0x8000800080008000) return 0;
  }
  ` : ""}
  let i: i32 = 0;
  let out = dst;
  do {
    const p = src + (<usize>i << 1);
    ${group.map(index => `const input${index} = v128.load(p, ${16 * index});`).join("\n    ")}
    ${group.map(index => `const tag${index} = v128.and(input${index}, SPLAT_F800);`).join("\n    ")}
    const short = ${combine(group.map(index => `i16x8.eq(tag${index}, SPLAT_ZERO)`))};
    const surrogate = ${combine(group.map(index => `i16x8.eq(tag${index}, SPLAT_D800_U16)`))};
    if (v128.any_true(v128.or(short, surrogate))) break;
    ${(exact === "tile" ? group.filter(index => !(index & 1)).map(index =>
      `__asSimdStoreBmpPair(out + ${24 * index}, input${index}, input${index + 1});`) :
      group.map(index => `__asSimdStoreBmp(out + ${24 * index}, input${index});`)).join("\n    ")}
    i += ${batch};
    out += ${batch * 3};
  } while (len - i >= remaining);
  ${exact ? "if (i != 0) store<u32>(out, 0);" : ""}
  return i;
}

function __asSimdBmpEntry(): void {
  if (i == 0 && len >= 16 + SAFE_MARGIN + ${batch - 8}) {
    const tag = load<u16>(src) & 0xf800;
    if (tag != 0 && tag != 0xd800) {
      i = __asSimdBmpRun(src, len, out, SAFE_MARGIN${resume ? ", false" : ""});
      out += <usize>i * 3;
    }
  }
}
`;
  const components = (src: string, suffix = "") => `
    const prefix${suffix} = v128.or(i16x8.shr_u(${src}, 12),
      v128.or(v128.and(i16x8.shl(${src}, 2), i16x8.splat(0x3f00)), i16x8.splat(<i16>0x80e0)));
    const tail${suffix} = v128.or(v128.and(${src}, i16x8.splat(0x3f)), i16x8.splat(0x80));`;
  const store = (src: string, dst: string) => `
    ${components(src)}
    v128.store(${dst}, i8x16.shuffle(prefix, tail, ${shuffle(0)}));
    v128.store(${dst}, i8x16.shuffle(prefix, tail, ${shuffle(4)}), 12);
  `;
  const indices = Array.from({ length: 8 }, (_, lane) => [2 * lane, 2 * lane + 1, 16 + 2 * lane]).flat();
  const pack = (suffix: string, first: number, count: number, prepend = 0) => {
    const bytes = [...Array(prepend).fill(17), ...indices.slice(first, first + count)];
    while (bytes.length < 16) bytes.push(17);
    return `i8x16.shuffle(prefix${suffix}, tail${suffix}, ${bytes.join(", ")})`;
  };
  const storeHelper = exact === "tile" ? `
@inline function __asSimdStoreBmpPair(dst: usize, a: v128, b: v128): void {
  ${components("a", "0")}
  ${components("b", "1")}
  v128.store(dst, ${pack("0", 0, 16)});
  v128.store(dst, v128.or(${pack("0", 16, 8)}, ${pack("1", 0, 8, 8)}), 16);
  v128.store(dst, ${pack("1", 8, 16)}, 32);
}
` : `
@inline function __asSimdStoreBmp(dst: usize, src: v128): void {
  ${exact === "split" ? `
  ${components("src")}
  v128.store(dst, ${pack("", 0, 16)});
  v128.store64_lane(dst, ${pack("", 16, 8)}, 0, 16);
  ` : store("src", "dst")}
}
`;
  const source = new Source(SourceKind.User, owner.normalizedPath, `
${schedule === "single" ? "" : `
${storeHelper}
${run}
`}
function __asSimdUtfBmp(): void {
  if (mask == 0) {
${store("inv", "out")}
    out += 24;
    i += 8;
    continue;
  }
}
${resume ? `
function __asSimdBmpResume(): void {
  if (len - i >= 32 + SAFE_MARGIN && !v128.any_true(oneOrTwoMask)) {
    const units = __asSimdBmpRun(src + (<usize>i << 1), len - i, out, SAFE_MARGIN, true);
    if (units != 0) {
      i += units;
      out += <usize>units * 3;
      continue;
    }
  }
}
` : ""}
`);
  const previous = parser.currentSource;
  parser.currentSource = owner;
  try {
    const tokenizer = new Tokenizer(source);
    if (schedule !== "single") {
      const storeHelper = parser.parseTopLevelStatement(tokenizer);
      const runHelper = parser.parseTopLevelStatement(tokenizer);
      const entry = parser.parseTopLevelStatement(tokenizer);
      if (!(storeHelper instanceof FunctionDeclaration) || !(runHelper instanceof FunctionDeclaration) ||
          !(entry instanceof FunctionDeclaration) || !(entry.body instanceof BlockStatement)) return false;
      owner.statements.push(storeHelper, runHelper);
      if (!cold) encoder.body.statements.splice(encoder.body.statements.indexOf(loop), 0, ...entry.body.statements);
    }
    if (single || resume) {
      const dispatch = parser.parseTopLevelStatement(tokenizer);
      if (!(dispatch instanceof FunctionDeclaration) || !(dispatch.body instanceof BlockStatement)) return false;
      if (single) {
        const [savedMask] = statements.splice(mask, 2);
        statements.splice(generic, 0, savedMask, ...dispatch.body.statements);
      }
      if (resume) {
        const reentry = parser.parseTopLevelStatement(tokenizer);
        if (!(reentry instanceof FunctionDeclaration) || !(reentry.body instanceof BlockStatement)) return false;
        statements.splice(generic, 0, ...reentry.body.statements);
      }
    }
    return true;
  } finally {
    parser.currentSource = previous;
  }
}

/** Dispatch long BMP runs without growing the ordinary encoder loop. Run
 * the suffix from the same eight-unit boundary as the ordinary encoder. */
export function wrapUtfBmpPrefix(parser: Parser, owner: Source,
  publicMode?: "fallback" | "entry" | "tail" | "isolated-tail"): boolean {
  const publicOnly = publicMode !== undefined;
  const tailDispatch = publicMode === "tail" || publicMode === "isolated-tail";
  const separateRun = publicMode === "isolated-tail";
  const encoder = owner.statements.find((stmt): stmt is FunctionDeclaration =>
    stmt instanceof FunctionDeclaration && stmt.name.text === encoderName);
  const grouped = owner.statements.find((stmt): stmt is FunctionDeclaration =>
    stmt instanceof FunctionDeclaration && stmt.name.text === "__asSimdBmpRun");
  if (!encoder || !grouped) return false;
  const runName = separateRun ? publicBmpRun : grouped.name.text;
  // A second caller can change how the ordinary BMP helper is inlined in
  // the transcoder. Give the public fallback its own run and pack helpers.
  let separateHelpers = "";
  if (separateRun) {
    const pack = owner.statements.find((stmt): stmt is FunctionDeclaration =>
      stmt instanceof FunctionDeclaration && stmt.name.text === "__asSimdStoreBmp");
    if (!pack) return false;
    const publicPack = "__asSimdStorePublicBmp";
    separateHelpers = ASTBuilder.build(pack).replaceAll(pack.name.text, publicPack) + "\n" +
      ASTBuilder.build(grouped).replaceAll(grouped.name.text, runName).replaceAll(pack.name.text, publicPack);
  }
  const namespace = owner.statements.find((stmt): stmt is NamespaceDeclaration =>
    stmt instanceof NamespaceDeclaration && stmt.name.text === "UTF8");
  const publicEncoder = namespace?.members.find((stmt): stmt is FunctionDeclaration =>
    stmt instanceof FunctionDeclaration && stmt.name.text === "encodeUnsafe");
  const publicBody = publicEncoder?.body;
  if (!(publicBody instanceof BlockStatement) || !publicEncoder || !namespace) return false;
  const scalarFallback = publicBody.statements.at(-1);
  if (!(scalarFallback instanceof ReturnStatement) ||
      !(scalarFallback.value instanceof CallExpression) ||
      !(scalarFallback.value.expression instanceof IdentifierExpression) ||
      scalarFallback.value.expression.text !== "scalarEncode") return false;
  const probeName = publicOnly ? publicBmpProbe : "__asSimdProbeBmpPrefix";
  const source = new Source(SourceKind.User, owner.normalizedPath, `
${separateHelpers}
function __asSimdTryBmpPrefix(src: usize, len: i32, dst: usize, first: u16): i32 {
  const sourceEnd = <u64>src + <u64>len * 2;
  const outputEnd = <u64>dst + <u64>len * 3;
  const limit = <u64>memory.size() << 16;
  if (sourceEnd > limit || outputEnd > limit || (sourceEnd > <u64>dst && outputEnd > <u64>src)) return 0;
  let ascii = 0;
  if (first <= 0x7f) {
    while (ascii < 16 && load<u16>(src + (<usize>ascii << 1)) <= 0x7f) ++ascii;
  }
  const warm = (ascii + 7) & ~7;
  for (let i = ascii; i < warm; ++i) {
    const tag = load<u16>(src + (<usize>i << 1)) & 0xf800;
    if (tag == 0 || tag == 0xd800) return 0;
  }
  const warmBytes = ascii + (warm - ascii) * 3;
  const units = ${runName}(src + (<usize>warm << 1), len - warm, dst + <usize>warmBytes, 12);
  if (units == 0) return 0;
  for (let i = 0; i < ascii; ++i) store<u8>(dst + <usize>i, <u8>load<u16>(src + (<usize>i << 1)));
  let out = dst + <usize>ascii;
  for (let i = ascii; i < warm; ++i) {
    const unit = load<u16>(src + (<usize>i << 1));
    store<u8>(out, <u8>(0xe0 | (unit >> 12)));
    store<u8>(out, <u8>(0x80 | ((unit >> 6) & 0x3f)), 1);
    store<u8>(out, <u8>(0x80 | (unit & 0x3f)), 2);
    out += 3;
  }
  const bytes = warmBytes + units * 3;
  const converted = warm + units;
  ${publicMode === "entry" || tailDispatch ? `
  return bytes + <i32>scalarEncode(src + (<usize>converted << 1), len - converted,
    dst + <usize>bytes, false, UTF8.ErrorMode.WTF8);
  ` : `
  const tail = ${publicOnly ? encoderName : bmpFallback}(src + (<usize>converted << 1), len - converted, dst + <usize>bytes);
  return tail < 0 ? -1 : bytes + tail;
  `}
}

${publicOnly ? "" : "@inline "}function ${probeName}(src: usize, len: i32, dst: usize): i32 {
  if (len >= 68 && len <= 0x2aaaaaaa) {
    const first = load<u16>(src);
    let tag = first & 0xf800;
    ${publicMode === "entry" ? "" : `
    if (first <= 0x7f && <u64>src + 34 <= (<u64>memory.size() << 16))
      tag = load<u16>(src, 32) & 0xf800;
    `}
    if (tag != 0 && tag != 0xd800) {
      return __asSimdTryBmpPrefix(src, len, dst, first);
    }
  }
  return 0;
}

${publicOnly ? "" : `
export function ${encoderName}(src: usize, len: i32, dst: usize): i32 {
  const bytes = __asSimdProbeBmpPrefix(src, len, dst);
  return bytes != 0 ? bytes : ${bmpFallback}(src, len, dst);
}
`}

function __asSimdBmpPublicFallback(): void {
  if (ASC_FEATURE_SIMD && !nullTerminated && errorMode == ErrorMode.WTF8) {
    const bytes = ${probeName}(str, len, buf);
    if (bytes > 0) return <usize>bytes;
  }
}
${publicMode === "entry" ? `
@unsafe export function encodeUnsafe(str: usize, len: i32, buf: usize,
    nullTerminated: bool = false, errorMode: ErrorMode = ErrorMode.WTF8): usize {
  if (ASC_FEATURE_SIMD && !nullTerminated && errorMode == ErrorMode.WTF8 &&
      len >= 68 && len <= 0x2aaaaaaa) {
    const tags = load<u32>(str) & 0xf800f800;
    const first = tags & 0xffff;
    const second = tags >> 16;
    if (first != 0 && first != 0xd800 && second != 0 && second != 0xd800) {
      const bytes = ${probeName}(str, len, buf);
      if (bytes > 0) return <usize>bytes;
    }
  }
  return ${publicBmpFallback}(str, len, buf, nullTerminated, errorMode);
}
` : ""}
${tailDispatch ? `
function ${publicBmpTail}(str: usize, len: i32, buf: usize, nullTerminated: bool, errorMode: UTF8.ErrorMode): usize {
  if (!nullTerminated && errorMode == UTF8.ErrorMode.WTF8) {
    const bytes = ${probeName}(str, len, buf);
    if (bytes > 0) return <usize>bytes;
  }
  return scalarEncode(str, len, buf, nullTerminated, errorMode);
}
` : ""}
`);
  const previous = parser.currentSource;
  parser.currentSource = owner;
  try {
    const tokenizer = new Tokenizer(source);
    const extraHelpers: FunctionDeclaration[] = [];
    if (separateRun) {
      for (let i = 0; i < 2; ++i) {
        const helper = parser.parseTopLevelStatement(tokenizer);
        if (!(helper instanceof FunctionDeclaration)) return false;
        extraHelpers.push(helper);
      }
      const run = extraHelpers[1].body;
      const remaining = run instanceof BlockStatement ? run.statements[0] : undefined;
      if (!(remaining instanceof VariableStatement) || remaining.declarations[0]?.name.text !== "remaining") return false;
      // Keep one more group for the public scalar tail so later identical
      // function folding cannot merge this run back into the transcoder.
      const declaration = remaining.declarations[0];
      declaration.initializer = Node.createIntegerLiteralExpression(i64_new(52), declaration.range);
    }
    const prefix = parser.parseTopLevelStatement(tokenizer);
    const probe = parser.parseTopLevelStatement(tokenizer);
    const entry = publicOnly ? undefined : parser.parseTopLevelStatement(tokenizer);
    const publicFallback = parser.parseTopLevelStatement(tokenizer);
    const publicEntry = publicMode === "entry" ? parser.parseTopLevelStatement(tokenizer) : undefined;
    const publicTail = tailDispatch ? parser.parseTopLevelStatement(tokenizer) : undefined;
    if (!(prefix instanceof FunctionDeclaration) || !(probe instanceof FunctionDeclaration) ||
        (!publicOnly && !(entry instanceof FunctionDeclaration)) || !(publicFallback instanceof FunctionDeclaration) ||
        !(publicFallback.body instanceof BlockStatement) ||
        (publicMode === "entry" && !(publicEntry instanceof FunctionDeclaration)) ||
        (tailDispatch && !(publicTail instanceof FunctionDeclaration))) return false;
    owner.statements.push(...extraHelpers, prefix, probe);
    if (entry) {
      encoder.name = Node.createIdentifierExpression(bmpFallback, encoder.name.range);
      encoder.flags &= ~CommonFlags.Export;
      owner.statements.push(entry);
    }
    if (publicEntry instanceof FunctionDeclaration) {
      publicEncoder.name = Node.createIdentifierExpression(publicBmpFallback, publicEncoder.name.range);
      publicEncoder.flags &= ~CommonFlags.Export;
      namespace.members.push(publicEntry);
    } else if (publicTail instanceof FunctionDeclaration) {
      scalarFallback.value.expression = Node.createIdentifierExpression(publicBmpTail, scalarFallback.value.expression.range);
      owner.statements.push(publicTail);
    } else {
      publicBody.statements.splice(publicBody.statements.length - 1, 0, ...publicFallback.body.statements);
    }
    return true;
  } finally {
    parser.currentSource = previous;
  }
}

/** Combine the pinned encoder's two separately declared sign masks. */
export function scheduleUtfEncodeMasks(parser: Parser, owner: Source, expose: boolean): boolean {
  const encoder = utfEncoder(owner);
  if (!(encoder instanceof FunctionDeclaration) || !(encoder.body instanceof BlockStatement)) return false;
  const loop = encoder.body.statements.find(stmt => stmt instanceof WhileStatement);
  if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement)) return false;
  const statements = loop.body.statements;
  const mask = statements.findIndex(stmt => stmt instanceof VariableStatement &&
    stmt.declarations.some(decl => decl.name.text === "mask"));
  if (mask < 0) return false;
  const source = new Source(SourceKind.User, owner.normalizedPath, expose ? `
const mask: u32 = (<u32>i8x16.bitmask(oneByteMask) & 0x5555) |
  (<u32>i8x16.bitmask(oneOrTwoMask) & 0xaaaa);
` : `
const mask: u32 = <u32>i8x16.bitmask(v128.bitselect(oneByteMask, oneOrTwoMask, i16x8.splat(0x00ff)));
`);
  const previous = parser.currentSource;
  parser.currentSource = owner;
  try {
    const replacement = parser.parseTopLevelStatement(new Tokenizer(source));
    if (!(replacement instanceof VariableStatement)) return false;
    statements[mask] = replacement;
    return true;
  } finally {
    parser.currentSource = previous;
  }
}

/** Each set bit in the packing index removes one byte from a three-byte lane. */
export function scheduleUtfEncodeLengths(parser: Parser, owner: Source, mode: UtfEncodeLengths): boolean {
  const encoder = utfEncoder(owner);
  if (!(encoder?.body instanceof BlockStatement)) return false;
  const loop = encoder.body.statements.find(stmt => stmt instanceof WhileStatement);
  if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement)) return false;
  const statements = loop.body.statements;
  const first = statements.findIndex(stmt => stmt instanceof VariableStatement &&
    stmt.declarations.length === 1 && stmt.declarations[0].name.text === "totalBytes0");
  const second = statements[first + 1];
  if (first < 0 || !(second instanceof VariableStatement) ||
      second.declarations.length !== 1 || second.declarations[0].name.text !== "totalBytes1") return false;

  // Separate byte sums stop at eight, so the nibble additions cannot carry
  // from the low byte into the high byte.
  const lengths = mode === "packed" ? `
const pairs = mask - ((mask >> 1) & 0x5555);
const nibbles = (pairs & 0x3333) + ((pairs >> 2) & 0x3333);
const counts = (nibbles + (nibbles >> 4)) & 0x0f0f;
const totalBytes0 = 12 - <i32>(counts & 0xff);
const totalBytes1 = 12 - <i32>(counts >> 8);
` : `
const totalBytes0 = 12 - <i32>popcnt(mask0);
const totalBytes1 = 12 - <i32>popcnt(mask1);
`;
  const source = new Source(SourceKind.User, owner.normalizedPath, `function __asSimdPackLengths(): void {${lengths}}`);
  const previous = parser.currentSource;
  parser.currentSource = owner;
  try {
    const fragment = parser.parseTopLevelStatement(new Tokenizer(source));
    if (!(fragment instanceof FunctionDeclaration) || !(fragment.body instanceof BlockStatement)) return false;
    statements.splice(first, 2, ...fragment.body.statements);
    return true;
  } finally {
    parser.currentSource = previous;
  }
}

/** Specialize the short BMP alphabet without changing the live packing table. */
export function scheduleUtfTwoByteEncode(parser: Parser, owner: Source, schedule: UtfTwoByteEncode): boolean {
  const encoder = utfEncoder(owner);
  if (!(encoder?.body instanceof BlockStatement)) return false;
  const publicPreset = schedule === "public" || schedule === "public-mixed";
  const mixed = schedule === "prefix-mixed" || schedule === "public-mixed";
  const prefix = schedule === "prefix" || mixed || publicPreset;
  const deferPadding = publicPreset || prefix && process.env["AS_SIMD_UTF_DEFER_PADDING"] === "1";
  const wide = publicPreset || deferPadding && process.env["AS_SIMD_UTF_TWO_BYTE_WIDTH"] === "32";
  const dispatchMode = publicPreset ? "public" : process.env["AS_SIMD_UTF_TWO_BYTE_DISPATCH"];
  const inline = prefix && (dispatchMode === "inline" || dispatchMode === "inline-word");
  const publicOnly = prefix && dispatchMode === "public";
  const publicCalls: CallExpression[] = [];
  if (publicOnly) {
    const namespace = owner.statements.find((stmt): stmt is NamespaceDeclaration =>
      stmt instanceof NamespaceDeclaration && stmt.name.text === "UTF8");
    const unsafeEncoder = namespace?.members.find((stmt): stmt is FunctionDeclaration =>
      stmt instanceof FunctionDeclaration && stmt.name.text === "encodeUnsafe");
    if (!unsafeEncoder?.body) return false;
    walk(unsafeEncoder.body, node => {
      if (node instanceof CallExpression && node.expression instanceof IdentifierExpression &&
          node.expression.text === encoderName && node.args.length === 3) publicCalls.push(node);
    });
    if (publicCalls.length !== 1) return false;
  }
  const exported = prefix && !inline && !publicOnly ? owner.statements.find((stmt): stmt is FunctionDeclaration =>
    stmt instanceof FunctionDeclaration && stmt.name.text === encoderName) : undefined;
  if (prefix && !inline && !publicOnly && !exported) return false;
  const loop = encoder.body.statements.find(stmt => stmt instanceof WhileStatement);
  if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement)) return false;
  const statements = loop.body.statements;
  const find = (name: string) => statements.findIndex(stmt =>
    stmt instanceof VariableStatement && stmt.declarations.some(decl => decl.name.text === name));
  const index = find(schedule === "fields" ? "s4" : "surrMask");
  if (index < 0) return false;
  if (schedule === "compact") return scheduleUtfTwoBytePack(parser, owner, encoder.body, loop, loop.body, index);
  const runName = prefix ? prefixRun : "__asSimdRunTwoBytes";
  const wideLoop = wide ? `
  // Keep the 16-unit loop below to find the exact exit after a failed tile.
  while (len - i >= remaining + 16) {
    const offset = <usize>i << 1;
    const inBase = src + offset;
    const a = v128.load(inBase);
    const c = v128.load(inBase, 32);
    const minimum = i16x8.splat(0x80);
    const width = i16x8.splat(0x780);
    const first = i16x8.ge_u(i16x8.sub(a, minimum), width);
    const third = i16x8.ge_u(i16x8.sub(c, minimum), width);
    ${mixed ? `
    const lo = load<u64>(inBase, 16);
    const hi = load<u64>(inBase, 24);
    const lo2 = load<u64>(inBase, 48);
    const hi2 = load<u64>(inBase, 56);
    const upper = (lo | hi | lo2 | hi2) & 0xf800f800f800f800;
    const bias: u64 = 0x7f807f807f807f80;
    const below = ~((lo + bias) & (hi + bias) & (lo2 + bias) & (hi2 + bias)) & 0x8000800080008000;
    if (<u32>v128.any_true(v128.or(first, third)) | <u32>((upper | below) != 0)) break;
    const out = dst + offset;
    v128.store(out, __asSimdEncodeTwoBytes(a));
    store<u64>(out, __asSimdEncodeTwoByteWord(lo), 16);
    store<u64>(out, __asSimdEncodeTwoByteWord(hi), 24);
    v128.store(out, __asSimdEncodeTwoBytes(c), 32);
    store<u64>(out, __asSimdEncodeTwoByteWord(lo2), 48);
    store<u64>(out, __asSimdEncodeTwoByteWord(hi2), 56);
    ` : `
    const b = v128.load(inBase, 16);
    const d = v128.load(inBase, 48);
    const second = i16x8.ge_u(i16x8.sub(b, minimum), width);
    const fourth = i16x8.ge_u(i16x8.sub(d, minimum), width);
    if (v128.any_true(v128.or(v128.or(first, second), v128.or(third, fourth)))) break;
    const out = dst + offset;
    v128.store(out, __asSimdEncodeTwoBytes(a));
    v128.store(out, __asSimdEncodeTwoBytes(b), 16);
    v128.store(out, __asSimdEncodeTwoBytes(c), 32);
    v128.store(out, __asSimdEncodeTwoBytes(d), 48);
    `}
    i += 32;
  }
  ` : "";
  const fallback = publicOnly ? encoderName : prefixFallback;
  const dispatchText = exported || publicOnly ? `
${publicOnly ? "" : "export "}function ${publicOnly ? publicPrefix : encoderName}(src: usize, len: i32, dst: usize): i32 {
  // Two eight-lane groups, one lookahead vector, and the stock 12-unit margin.
  const remaining = 36;
  if (len >= remaining && len <= 0x2aaaaaaa &&
      <u32>(<i32>load<u16>(src) - 0x80) < 0x780) {
    const units = ${runName}(src, len, dst, remaining);
    if (units != 0) {
      const bytes = units << 1;
      const suffix = ${fallback}(src + <usize>bytes, len - units, dst + <usize>bytes);
      return suffix < 0 ? -1 : bytes + suffix;
    }
  }
  return ${fallback}(src, len, dst);
}
` : inline ? `
function __asSimdTwoByteDispatch(): void {
  const remaining = 24 + SAFE_MARGIN;
  if (i == 0 && len >= remaining && len <= 0x2aaaaaaa) {
    ${dispatchMode === "inline-word" ? `
    // The stock first iteration loads 16 bytes before it stores anything.
    const first = load<u64>(src);
    const maybeTwoBytes = (first & 0xf800f800f800f800) == 0 &&
      ((first + 0x7f807f807f807f80) & 0x8000800080008000) == 0x8000800080008000;
    ` : `const maybeTwoBytes = <u32>(<i32>load<u16>(src) - 0x80) < 0x780;`}
    if (maybeTwoBytes) {
      i = ${runName}(src, len, out, remaining);
      out += <usize>i << 1;
    }
  }
}
` : `
function __asSimdTwoByteDispatch(): void {
  const remaining = 24 + SAFE_MARGIN;
  ${schedule === "entry" ? `
  if (i == 0 && len >= remaining && <u32>(<i32>load<u16>(src) - 0x80) < 0x780) {
    i = ${runName}(src, len, out, remaining);
    out += <usize>i << 1;
  }` : `
  if (len - i >= remaining && i16x8.all_true(v128.andnot(oneOrTwoMask, oneByteMask))) {
    const units = ${runName}(src + (<usize>i << 1), len - i, out, remaining);
    if (units != 0) {
      i += units;
      out += <usize>units << 1;
      continue;
    }
  }`}
}
`;
  const source = new Source(SourceKind.User, owner.normalizedPath, schedule === "fields" ? `
const s4 = i16x8.all_true(oneOrTwoMask)
  ? v128.or(v128.and(i16x8.shl(inv, 2), i16x8.splat(0x1f00)), SPLAT_C0E0)
  : v128.xor(s3, m0);
` : `
@inline function __asSimdEncodeTwoBytes(input: v128): v128 {
  const lead = v128.or(i16x8.shr_u(input, 6), i16x8.splat(0xc0));
  const trail = v128.and(i16x8.shl(input, 8), i16x8.splat(0x3f00));
  return v128.or(v128.or(lead, trail), i16x8.splat(<i16>0x8000));
}

${mixed ? `
@inline function __asSimdEncodeTwoByteWord(input: u64): u64 {
  const lead = (input >> 6) & 0x001f001f001f001f;
  const trail = (input << 8) & 0x3f003f003f003f00;
  return lead | trail | 0x80c080c080c080c0;
}
` : ""}
function ${runName}(src: usize, len: i32, dst: usize, remaining: i32): i32 {
  const srcEnd = <u64>src + <u64>len * 2;
  const dstEnd = <u64>dst + <u64>len * 3;
  const limit = <u64>memory.size() << 16;
  const row = PACK_123_PTR + (0xaa << 5);
  if (srcEnd > limit || dstEnd > limit || (srcEnd > <u64>dst && dstEnd > <u64>src) ||
      (dstEnd > <u64>row && <u64>dst < <u64>row + 17)) return 0;
  // The generic loop reads this row twice for a two-byte vector. Use its
  // direct encoding only while the live length and shuffle row agree.
  if (load<u8>(row) != 8 || v128.any_true(v128.xor(v128.load(row, 1),
      i8x16(3, 1, 7, 5, 11, 9, 15, 13, -128, -128, -128, -128, -128, -128, -128, -128)))) return 0;

  let i: i32 = 0;
  ${wideLoop}
  while (len - i >= remaining) {
    const offset = <usize>i << 1;
    const a = v128.load(src + offset);
    ${mixed ? `
    const low = load<u64>(src + offset, 16);
    const high = load<u64>(src + offset, 24);
    const upper = (low | high) & 0xf800f800f800f800;
    // When upper is zero, this addition cannot carry between lanes.
    // The 0x7f80 bias sets bit 15 at U+0080.
    const below = ~((low + 0x7f807f807f807f80) & (high + 0x7f807f807f807f80)) & 0x8000800080008000;
    const first = i16x8.sub(a, i16x8.splat(0x80));
    const invalid = v128.any_true(i16x8.ge_u(first, i16x8.splat(0x780)));
    if (<u32>invalid | <u32>((upper | below) != 0)) break;
    const out = dst + offset;
    v128.store(out, __asSimdEncodeTwoBytes(a));
    store<u64>(out, __asSimdEncodeTwoByteWord(low), 16);
    store<u64>(out, __asSimdEncodeTwoByteWord(high), 24);
    ` : `
    const b = v128.load(src + offset, 16);
    const first = i16x8.sub(a, i16x8.splat(0x80));
    const second = i16x8.sub(b, i16x8.splat(0x80));
    const limit = i16x8.splat(0x780);
    if (v128.any_true(v128.or(i16x8.ge_u(first, limit), i16x8.ge_u(second, limit)))) break;
    const out = dst + offset;
    v128.store(out, __asSimdEncodeTwoBytes(a));
    v128.store(out, __asSimdEncodeTwoBytes(b), 16);
    `}
    ${deferPadding ? "" : "store<u64>(out, 0, 32);"}
    i += 16;
  }
  ${deferPadding ? `
  // Later groups overwrite earlier padding. Preserve the final eight
  // bytes before entering the ordinary encoder with the remaining input.
  if (i != 0) store<u64>(dst + (<usize>i << 1), 0);
  ` : ""}
  return i;
}

${dispatchText}
`);
  const previous = parser.currentSource;
  parser.currentSource = owner;
  try {
    const tokenizer = new Tokenizer(source);
    if (schedule === "fields") {
      const replacement = parser.parseTopLevelStatement(tokenizer);
      if (!(replacement instanceof VariableStatement)) return false;
      statements[index] = replacement;
      return true;
    }
    const encode = parser.parseTopLevelStatement(tokenizer);
    const word = mixed ? parser.parseTopLevelStatement(tokenizer) : undefined;
    const run = parser.parseTopLevelStatement(tokenizer);
    const dispatch = parser.parseTopLevelStatement(tokenizer);
    if (!(encode instanceof FunctionDeclaration) || (mixed && !(word instanceof FunctionDeclaration)) ||
        !(run instanceof FunctionDeclaration) ||
        !(dispatch instanceof FunctionDeclaration) || !(dispatch.body instanceof BlockStatement)) return false;
    owner.statements.push(encode, run);
    if (word instanceof FunctionDeclaration) owner.statements.push(word);
    if (exported) {
      exported.name = Node.createIdentifierExpression(prefixFallback, exported.name.range);
      exported.flags &= ~CommonFlags.Export;
      owner.statements.push(dispatch);
    } else if (publicOnly) {
      const call = publicCalls[0];
      call.expression = Node.createIdentifierExpression(publicPrefix, call.expression.range);
      owner.statements.push(dispatch);
    } else if (schedule === "entry" || inline)
      encoder.body.statements.splice(encoder.body.statements.indexOf(loop), 0, ...dispatch.body.statements);
    else statements.splice(index, 0, ...dispatch.body.statements);
    return true;
  } finally {
    parser.currentSource = previous;
  }
}

/** Keep the zero-surrogate case out of the movemask path. Optionally carry the
 * per-lane ASCII classification through the existing one-vector handoff. */
export function scheduleUtfEncodeProbes(parser: Parser, owner: Source, mode: UtfEncodeProbes): boolean {
  const encoder = utfEncoder(owner);
  if (!(encoder instanceof FunctionDeclaration) || !(encoder.body instanceof BlockStatement)) return false;
  const loop = encoder.body.statements.find(stmt => stmt instanceof WhileStatement);
  if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement)) return false;
  const statements = loop.body.statements;
  const declaration = (name: string) => statements.findIndex(stmt =>
    stmt instanceof VariableStatement && stmt.declarations.some(item => item.name.text === name));
  const surrBits = declaration("surrBits");
  const surrogates = statements[surrBits + 1];
  const asciiMask = declaration("oneByteMask");
  const ascii = statements[asciiMask - 1];
  if (surrBits < 0 || !(surrogates instanceof IfStatement) ||
      !(surrogates.ifTrue instanceof BlockStatement) ||
      (mode === "reuse" && (asciiMask < 1 || !(ascii instanceof IfStatement)))) return false;

  const source = new Source(SourceKind.User, owner.normalizedPath, `
function __asSimdEncodeProbes(): void {
  if (v128.any_true(surrMask)) {}
  let oneByteMask = i16x8.le_u(inv, i16x8.splat(127));
  if (i16x8.all_true(oneByteMask)) {
    const nextIn = v128.load(inBase, 16);
    const nextMask = i16x8.le_u(nextIn, i16x8.splat(127));
    if (!i16x8.all_true(nextMask)) {
      const packed = i8x16.narrow_i16x8_u(inv, inv);
      v128.store64_lane(out, packed, 0);
      i += 8;
      out += 8;
      inv = nextIn;
      oneByteMask = nextMask;
    } else {
      const packed = i8x16.narrow_i16x8_u(inv, nextIn);
      v128.store(out, packed);
      i += 16;
      out += 16;
      continue;
    }
  }
}
`);
  const previous = parser.currentSource;
  parser.currentSource = owner;
  try {
    const fragment = parser.parseTopLevelStatement(new Tokenizer(source));
    if (!(fragment instanceof FunctionDeclaration) || !(fragment.body instanceof BlockStatement)) return false;
    const [guard, cachedMask, asciiDispatch] = fragment.body.statements;
    if (!(guard instanceof IfStatement)) return false;
    surrogates.condition = guard.condition;
    surrogates.ifTrue.statements.unshift(...statements.splice(surrBits, 1));
    // The replacement keeps both input loads and both stores in order.
    if (mode === "reuse") statements.splice(asciiMask - 1, 2, cachedMask, asciiDispatch);
    return true;
  } finally {
    parser.currentSource = previous;
  }
}
