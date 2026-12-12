import {
  BlockStatement, FunctionDeclaration, IfStatement, Parser, Source, SourceKind, Tokenizer, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";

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

export type UtfEncodeSchedule = "direct" | "points" | "entry";

function run(atEntry: boolean): string {
  return `
    const srcEnd = <u64>src + <u64>len * 2;
    const dstEnd = <u64>dst + <u64>len * 3;
    const limit = <u64>memory.size() << 16;
    // Preserve the order of accesses for overlaps and potentially trapping calls.
    if (srcEnd <= limit && dstEnd <= limit && (srcEnd <= <u64>dst || dstEnd <= <u64>src)) {
      ${atEntry ? "" : "const start = i;"}
      let low = ${atEntry ? "v128.load(src)" : "inv"};
      while (true) {
        const high = v128.load(src + (<usize>i << 1), 16);
        const expected = i32x4.splat(0xdc00d800);
        const mismatch = v128.or(v128.xor(low, expected), v128.xor(high, expected));
        if (v128.any_true(v128.and(mismatch, i32x4.splat(0xfc00fc00)))) break;
        v128.store(out, __asSimdEncodeFourSurrogates(low));
        v128.store(out, __asSimdEncodeFourSurrogates(high), 16);
        i += batch;
        out += 32;
        if (len - i < remaining) break;
        low = v128.load(src + (<usize>i << 1));
      }
      ${atEntry ? "" : "if (i != start) continue;"}
    }
`;
}

const inlineDispatch = `
function __asSimdEncodeDispatch(): void {
  // Keep every pair inside the original vector loop, which can read ahead.
  const batch = 16;
  const remaining = batch + 16 + SAFE_MARGIN - 2;
  if (surrBits == 0xffff && len - i >= remaining) {
${run(false)}
  }
}
`;

const entryDispatch = `
function __asSimdEncodeDispatch(): void {
  const batch = 16;
  const remaining = batch + 16 + SAFE_MARGIN - 2;
  // At this length the original loop's first action is to load 16 bytes.
  // A word test rejects ordinary text before entering the checked SIMD loop.
  if (len >= remaining && (load<u64>(src) & 0xfc00fc00fc00fc00) == 0xdc00d800dc00d800) {
${run(true)}
  }
}
`;

function sourceText(packing: UtfEncodeSchedule): string {
  return `
@inline function __asSimdEncodeFourSurrogates(input: v128): v128 {
${packing === "direct" ? direct : points}
}
${packing === "entry" ? entryDispatch : inlineDispatch}
`;
}

/** Schedule runs inside the fingerprinted utf-as encoder. */
export function scheduleUtfSupplementaryEncode(parser: Parser, owner: Source, packing: UtfEncodeSchedule): boolean {
  const encoder = owner.statements.find(
    stmt => stmt instanceof FunctionDeclaration && stmt.name.text === "utf16le_to_utf8",
  );
  if (!(encoder instanceof FunctionDeclaration) || !(encoder.body instanceof BlockStatement)) return false;
  const loop = encoder.body.statements[5];
  if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement)) return false;
  const surrogates = loop.body.statements[9];
  if (!(surrogates instanceof IfStatement) || !(surrogates.ifTrue instanceof BlockStatement)) return false;

  const source = new Source(SourceKind.User, owner.normalizedPath, sourceText(packing));
  const tokenizer = new Tokenizer(source);
  const previous = parser.currentSource;
  parser.currentSource = owner;
  try {
    const pack = parser.parseTopLevelStatement(tokenizer);
    const dispatch = parser.parseTopLevelStatement(tokenizer);
    if (!(pack instanceof FunctionDeclaration) || !(dispatch instanceof FunctionDeclaration) ||
        !(dispatch.body instanceof BlockStatement)) return false;
    owner.statements.push(pack);
    if (packing === "entry") encoder.body.statements.splice(5, 0, ...dispatch.body.statements);
    else surrogates.ifTrue.statements.unshift(...dispatch.body.statements);
    return true;
  } finally {
    parser.currentSource = previous;
  }
}
