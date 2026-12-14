import { createHash } from "node:crypto";
import {
  ASTBuilder, BlockStatement, FunctionDeclaration, Parser, Source, SourceKind, Tokenizer, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { wordCodePoints } from "./utf-supplementary.js";

const path = "~lib/utf-as/assembly/utf/";
const signatures = {
  utf8: "17da1511bb203190bd69b20daf901638dc0ff6ac7f9b97b20a1ffb720212ec59",
  utf8_swar: "752dcc196f6e9b44612d5fbb7247e64de0c77e3d4073342a164905eae34b2ab4",
};

const disjoint = `
@inline function __asSimdUtfDisjoint(src: usize, read: u64, dst: usize, write: u64): bool {
  const limit = <u64>memory.size() << 16;
  const srcEnd = <u64>src + read;
  const dstEnd = <u64>dst + write;
  return srcEnd <= limit && dstEnd <= limit && (srcEnd <= dst || dstEnd <= src);
}
`;

const supplementary = wordCodePoints + disjoint + `
function __asSimdUtfDecodeWords(src: usize, len: i32, dst: usize, a: u64, b: u64): i32 {
  if (!__asSimdUtfDisjoint(src, <u64>len, dst, <u64>len * 2)) return 0;
  let offset = 0;
  while (true) {
    if ((((a ^ 0x808080f0808080f0) | (b ^ 0x808080f0808080f0)) & 0xc0c0c0f8c0c0c0f8) != 0) break;
    const p = __asSimdUtfWordPoints(a), q = __asSimdUtfWordPoints(b);
    if (((p | q) & 0xfff00000fff00000) != 0) break;
    store<u64>(dst + <usize>offset, __asSimdUtfWordPairs(p));
    store<u64>(dst + <usize>offset, __asSimdUtfWordPairs(q), 8);
    offset += 16;
    if (len - offset < 16) break;
    a = load<u64>(src + <usize>offset);
    b = load<u64>(src + <usize>offset, 8);
  }
  return offset;
}

@inline function __asSimdUtfEncodeWord(input: u64): u64 {
  const mask: u64 = 0x000003ff000003ff;
  const points = (((input & mask) << 10) | ((input >> 16) & mask)) + 0x0001000000010000;
  return 0x808080f0808080f0 | ((points >> 18) & 0x0000000700000007) |
    ((points >> 4) & 0x00003f0000003f00) | ((points << 10) & 0x003f0000003f0000) |
    ((points << 24) & 0x3f0000003f000000);
}

function __asSimdUtfEncodeWords(src: usize, len: i32, dst: usize, a: u64, b: u64): i32 {
  if (!__asSimdUtfDisjoint(src, <u64>len * 2, dst, <u64>len * 3)) return 0;
  let offset = 0;
  while (true) {
    if ((((a ^ 0xdc00d800dc00d800) | (b ^ 0xdc00d800dc00d800)) & 0xfc00fc00fc00fc00) != 0) break;
    store<u64>(dst + <usize>offset, __asSimdUtfEncodeWord(a));
    store<u64>(dst + <usize>offset, __asSimdUtfEncodeWord(b), 8);
    offset += 16;
    if (len - (offset >> 1) < 8) break;
    a = load<u64>(src + <usize>offset);
    b = load<u64>(src + <usize>offset, 8);
  }
  return offset;
}

function decodeDispatch(): void {
  if ((w0 & 0xf8) == 0xf0 && len <= 0x3fffffff) {
    const bytes = __asSimdUtfDecodeWords(src + <usize>pos, len - pos, out, w0, w1);
    if (bytes != 0) {
      pos += bytes;
      out += <usize>bytes;
      continue;
    }
  }
}

function encodeDispatch(): void {
  if (len <= 0x3fffffff &&
      (((w0 ^ 0xdc00d800dc00d800) | (w1 ^ 0xdc00d800dc00d800)) & 0xfc00fc00fc00fc00) == 0) {
    const bytes = __asSimdUtfEncodeWords(base, len - i, out, w0, w1);
    if (bytes != 0) {
      i += bytes >> 1;
      out += <usize>bytes;
      continue;
    }
  }
}
`;

const bmp = disjoint + `
@inline function __asSimdUtfDecodeTripletPair(word: u64): u64 {
  if ((word & 0xc0c0f0c0c0f0) != 0x8080e08080e0) return ~<u64>0;
  // Separate two packed triplets into 32-bit lanes.
  const lanes = (word & 0xffffff) | ((word & 0xffffff000000) << 8);
  const points = ((lanes & 0x0000000f0000000f) << 12) |
    ((lanes >> 2) & 0x00000fc000000fc0) | ((lanes >> 16) & 0x0000003f0000003f);
  const low = <u32>points, high = <u32>(points >> 32);
  if (min(low, high) < 0x800 || (low & 0xf800) == 0xd800 || (high & 0xf800) == 0xd800)
    return ~<u64>0;
  return low | (<u64>high << 16);
}

function __asSimdUtfDecodeTriplets(src: usize, len: i32, dst: usize, a: u64, b: u64): i32 {
  if (!__asSimdUtfDisjoint(src, <u64>len, dst, <u64>len * 2)) return 0;
  let consumed = 0, written: usize = 0;
  while (true) {
    const low = __asSimdUtfDecodeTripletPair(a);
    const high = __asSimdUtfDecodeTripletPair((a >> 48) | (b << 16));
    if ((low | high) >> 32 != 0) break;
    store<u64>(dst + written, low | (high << 32));
    consumed += 12;
    written += 8;
    if (len - consumed < 16) break;
    a = load<u64>(src + <usize>consumed);
    b = load<u64>(src + <usize>consumed, 8);
  }
  return consumed;
}

@inline function __asSimdUtfEmptyHalfword(word: u64): bool {
  return ((word - 0x0001000100010001) & ~word & 0x8000800080008000) != 0;
}

@inline function __asSimdUtfEncodeTripletPair(word: u64): u64 {
  const lanes = (word & 0xffff) | ((word & 0xffff0000) << 16);
  const bytes = 0x008080e0008080e0 | ((lanes >> 12) & 0x0000000f0000000f) |
    ((lanes << 2) & 0x00003f0000003f00) | ((lanes << 16) & 0x003f0000003f0000);
  return (bytes & 0xffffff) | ((bytes >> 8) & 0xffffff000000);
}

function __asSimdUtfEncodeTriplets(src: usize, len: i32, dst: usize, a: u64, b: u64): i32 {
  if (!__asSimdUtfDisjoint(src, <u64>len * 2, dst, <u64>len * 3)) return 0;
  let consumed = 0, written: usize = 0;
  const field = 0xf800f800f800f800, surrogate = 0xd800d800d800d800;
  while (true) {
    const x = a & field, y = b & field;
    if (__asSimdUtfEmptyHalfword(x) || __asSimdUtfEmptyHalfword(y) ||
        __asSimdUtfEmptyHalfword(x ^ surrogate) || __asSimdUtfEmptyHalfword(y ^ surrogate)) break;
    const p = __asSimdUtfEncodeTripletPair(a), q = __asSimdUtfEncodeTripletPair(a >> 32);
    const r = __asSimdUtfEncodeTripletPair(b), s = __asSimdUtfEncodeTripletPair(b >> 32);
    store<u64>(dst + written, p | (q << 48));
    store<u64>(dst + written, (q >> 16) | (r << 32), 8);
    store<u64>(dst + written, (r >> 32) | (s << 16), 16);
    consumed += 8;
    written += 24;
    if (len - consumed < 8) break;
    a = load<u64>(src + (<usize>consumed << 1));
    b = load<u64>(src + (<usize>consumed << 1), 8);
  }
  return consumed;
}

function decodeDispatch(): void {
  if ((w0 & 0xf0) == 0xe0 && len <= 0x3fffffff) {
    const bytes = __asSimdUtfDecodeTriplets(src + <usize>pos, len - pos, out, w0, w1);
    if (bytes != 0) {
      pos += bytes;
      out += <usize>(bytes / 3) * 2;
      continue;
    }
  }
}

function encodeDispatch(): void {
  const firstClass = <u32>w0 & 0xf800;
  if (firstClass != 0 && firstClass != 0xd800 && len <= 0x3fffffff &&
      !__asSimdUtfEmptyHalfword(w0 & 0xf800f800f800f800)) {
    const units = __asSimdUtfEncodeTriplets(base, len - i, out, w0, w1);
    if (units != 0) {
      i += units;
      out += <usize>units * 3;
      continue;
    }
  }
}
`;

function firstLoop(source: Source, name: string): BlockStatement | undefined {
  const declaration = source.statements.find(
    stmt => stmt instanceof FunctionDeclaration && stmt.name.text === name,
  );
  if (!(declaration instanceof FunctionDeclaration) || !(declaration.body instanceof BlockStatement)) return;
  const loop = declaration.body.statements.find(stmt => stmt instanceof WhileStatement);
  if (loop instanceof WhileStatement && loop.body instanceof BlockStatement) return loop.body;
  return undefined;
}

export function scheduleUtfSwarTranscode(parser: Parser, mode: "supplementary" | "bmp"): boolean {
  for (const [name, hash] of Object.entries(signatures)) {
    const source = parser.sources.find(source => source.internalPath === path + name);
    if (!source || createHash("sha256").update(ASTBuilder.build(source)).digest("hex") !== hash) return false;
  }
  const owner = parser.sources.find(source => source.internalPath === path + "utf8_swar")!;
  const decode = firstLoop(owner, "utf8_to_utf16le_swar");
  const encode = firstLoop(owner, "utf16le_to_utf8_swar");
  if (!decode || !encode) return false;

  const previous = parser.currentSource;
  const helpers = mode === "bmp" ? bmp : supplementary;
  const tokenizer = new Tokenizer(new Source(SourceKind.User, owner.normalizedPath, helpers));
  const declarations: FunctionDeclaration[] = [];
  parser.currentSource = owner;
  try {
    for (let i = 0; i < 8; i++) {
      const declaration = parser.parseTopLevelStatement(tokenizer);
      if (!(declaration instanceof FunctionDeclaration)) return false;
      declarations.push(declaration);
    }
  } finally {
    parser.currentSource = previous;
  }
  const decodeDispatch = declarations[6].body;
  const encodeDispatch = declarations[7].body;
  if (!(decodeDispatch instanceof BlockStatement) || !(encodeDispatch instanceof BlockStatement)) return false;
  // Both upstream loops try two ASCII paths before reaching their dirty block.
  decode.statements.splice(4, 0, ...decodeDispatch.statements);
  encode.statements.splice(5, 0, ...encodeDispatch.statements);
  owner.statements.push(...declarations.slice(0, 6));
  return true;
}
