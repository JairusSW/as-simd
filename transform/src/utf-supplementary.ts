import { createHash } from "node:crypto";
import {
  ASTBuilder, BlockStatement, FunctionDeclaration, Parser, Source, SourceKind, Tokenizer,
} from "assemblyscript/dist/assemblyscript.js";

// These signatures describe the parsed utf-as decoder, its ASCII branch and
// the declarations that supply the two lookup addresses. Never infer the
// format from a function or package name alone.
const path = "~lib/utf-as/assembly/utf/";
const recognized = new Map([
  ["utf8", "17da1511bb203190bd69b20daf901638dc0ff6ac7f9b97b20a1ffb720212ec59"],
  ["common", "4b43dfe185473d1cfb37ebd8952739e41abbfc22bc39eac5da3947875e6d7166"],
  ["tables", "3d275bf5548365ad3ba14c7ada8ba9ef943259f4cc17cd7c72edfce26e7cae00"],
]);

const helpers = `
@inline function __asSimdUtfShape(input: v128): v128 {
  return v128.xor(v128.and(input, i32x4.splat(0xc0c0c0f8)), i32x4.splat(0x808080f0));
}

@inline function __asSimdUtfCodePoints(input: v128): v128 {
  return v128.or(
    v128.or(i32x4.shl(v128.and(input, i32x4.splat(7)), 18),
            i32x4.shl(v128.and(input, i32x4.splat(0x3f00)), 4)),
    v128.or(v128.and(i32x4.shr_u(input, 10), i32x4.splat(0xfc0)),
            v128.and(i32x4.shr_u(input, 24), i32x4.splat(0x3f))),
  );
}

@inline function __asSimdUtfPair(cp: v128): v128 {
  const biased = i32x4.sub(cp, i32x4.splat(0x10000));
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
  while (len - pos >= 80) {
    const ptr = src + <usize>pos;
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
    const lo = i32x4.min_u(i32x4.min_u(p, q), i32x4.min_u(r, s));
    const hi = i32x4.max_u(i32x4.max_u(p, q), i32x4.max_u(r, s));
    if (v128.any_true(v128.or(i32x4.lt_u(lo, i32x4.splat(0x10000)),
                              i32x4.gt_u(hi, i32x4.splat(0x10ffff))))) break;

    // The final word establishes the boundary after 60 bytes. The generic
    // loop consumes only its first three four-byte characters at this point.
    const out = dst + <usize>pos;
    v128.store(out, __asSimdUtfPair(p));
    v128.store(out, __asSimdUtfPair(q), 16);
    v128.store(out, __asSimdUtfPair(r), 32);
    const tail = __asSimdUtfPair(s);
    v128.store64_lane(out, tail, 0, 48);
    v128.store32_lane(out, tail, 2, 56);
    pos += 60;
  }
  return pos;
}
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

/** Insert a supplementary prefix before the loop of a recognized decoder. */
export function scheduleSupplementaryUtf(parser: Parser): boolean {
  const files = new Map(parser.sources
    .filter(source => source.internalPath.startsWith(path))
    .map(source => [source.internalPath.slice(path.length), source]));
  for (const [name, signature] of recognized) {
    const found = files.get(name);
    if (!found || createHash("sha256").update(ASTBuilder.build(found)).digest("hex") !== signature)
      return false;
  }
  const owner = files.get("utf8")!;
  const decoder = owner.statements.find(
    stmt => stmt instanceof FunctionDeclaration && stmt.name.text === "utf8_to_utf16le",
  );
  if (!(decoder instanceof FunctionDeclaration) || !(decoder.body instanceof BlockStatement))
    return false;

  const source = new Source(SourceKind.User, owner.normalizedPath, helpers + dispatch);
  const tokenizer = new Tokenizer(source);
  const previous = parser.currentSource;
  const declarations: FunctionDeclaration[] = [];
  parser.currentSource = owner;
  try {
    for (let i = 0; i < 5; i++) {
      const declaration = parser.parseTopLevelStatement(tokenizer);
      if (!(declaration instanceof FunctionDeclaration)) return false;
      declarations.push(declaration);
    }
  } finally {
    parser.currentSource = previous;
  }
  const entry = declarations.pop()?.body;
  if (!(entry instanceof BlockStatement)) return false;
  decoder.body.statements.splice(4, 0, ...entry.statements);
  owner.statements.push(...declarations);
  return true;
}
