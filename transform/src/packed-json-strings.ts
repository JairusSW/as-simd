import { createHash } from "node:crypto";
import {
  BlockStatement, FunctionDeclaration, IfStatement, Parser, Source, SourceKind, Tokenizer,
  VariableStatement, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { hasJsonBackslash } from "./json-delimiter-proof.js";
import { buildProofText } from "./source-tree.js";

type PackedStringMode = "gp" | "simd" | "both" | "quoted";

// The proof depends on the original short writer's forward-access semantics
// and on the exact lane constants used by the medium classifier. Other
// declarations in the package may change independently.
const recognized = new Set([
  "SPLAT_0022", "SPLAT_005C", "SPLAT_0020", "SURROGATE_MASK", "SURROGATE_BASE",
  "BYTE_QUOTE", "BYTE_BACKSLASH", "BYTE_SPACE",
  "serializeMediumStringReservedAt_SIMD", "hasStringSpecial", "serializeShortStringReservedAt_SIMD",
]);
const signature = "963edc25b02cd3f9fcd40c344767c19b7d7d152a2ac38a524345fffd54f0240e";
const cleanSuffixDeclarations = new Set([
  "SPLAT_0022", "SPLAT_005C", "SPLAT_0020", "SURROGATE_MASK", "SURROGATE_BASE", "SURROGATE_LOW_BOUND",
  "BYTE_QUOTE", "BYTE_BACKSLASH", "BYTE_SPACE", "copyCleanAfterEscape", "copyCleanUnicode",
]);
const cleanSuffixSignature = "92a6b4a2323d016015ec9b1c023fbe9dbdd6d457d929786e5265e6287fbc06eb";
const helpers = new Set([
  "__packedStringPage", "__packedStringZero", "__packedStringGp", "__packedStringShort", "__packedStringMedium",
]);

const implementation = `
@inline
function __packedStringPage(src: usize, size: u32, dst: usize): bool {
  const end = src + size;
  const finish = dst + size + 3;
  const payload = dst + 2;
  // A page is wholly readable or trapping. Keep the original access order
  // when either span crosses a page or a forward write could change a read.
  return end > src && ((src ^ (end - 1)) | (dst ^ finish)) < 65536 &&
    (payload <= src || payload >= end);
}

@inline
function __packedStringZero(word: u64): bool {
  return ((word - 0x0001000100010001) & ~word & 0x8000800080008000) != 0;
}

@inline
function __packedStringGp(word: u64): bool {
  // This is an ASCII fast path. Every other value uses the original writer.
  if (word & 0xFF80FF80FF80FF80) return false;
  if (__packedStringZero(word & 0xFFE0FFE0FFE0FFE0)) return false;
  return !__packedStringZero(word ^ 0x0022002200220022) &&
    !__packedStringZero(word ^ 0x005C005C005C005C);
}

@inline
function __packedStringShort(a: u64, b: u64): bool {
  if (PACKED_STRING_MODE == 1) return __packedStringGp(a) && __packedStringGp(b);
  return !hasStringSpecial(i64x2.replace_lane(i64x2.splat(a), 1, b));
}

@inline
function __packedStringMedium(a: v128, b: v128): bool {
  const bytes = i8x16.narrow_i16x8_s(a, b);
  const ascii = v128.or(i8x16.eq(bytes, BYTE_QUOTE), v128.or(
    i8x16.eq(bytes, BYTE_BACKSLASH), i8x16.lt_u(bytes, BYTE_SPACE),
  ));
  const first = i16x8.eq(v128.and(a, SURROGATE_MASK), SURROGATE_BASE);
  const last = i16x8.eq(v128.and(b, SURROGATE_MASK), SURROGATE_BASE);
  return !v128.any_true(v128.or(ascii, v128.or(first, last)));
}

function __shortProbe(): void {
  if (srcSize >= 4 && srcSize < 16 && !(srcSize & 1) &&
      __packedStringPage(srcStart, srcSize, dstStart)) {
    const end = srcStart + srcSize;
    const dst = dstStart + 2;
    if (PACKED_STRING_MODE == 4) {
      if (srcSize == 4) {
        const word = load<u32>(srcStart);
        if (!hasStringSpecial(i32x4.splat(word))) {
          store<u64>(dstStart, (<u64>word << 16) | 0x0022000000000022);
          return dstStart + 8;
        }
      } else {
        let first: u64;
        let last: u64;
        let special: bool;
        if (srcSize == 6) {
          first = <u64>load<u32>(srcStart) | (<u64>load<u32>(end - 4) << 16);
          last = first << 16;
          // The spare lane is a space, so it never requests escaping.
          special = hasStringSpecial(i64x2.splat(first | 0x0020000000000000));
        } else {
          first = load<u64>(srcStart);
          last = load<u64>(end - 8);
          special = hasStringSpecial(i64x2.replace_lane(i64x2.splat(first), 1, last));
        }
        if (!special) {
          store<u64>(dstStart, (first << 16) | 34);
          if (srcSize == 14) store<u16>(dstStart + 8, <u16>(first >> 48));
          store<u64>(dstStart + srcSize - 4, (last >> 16) | 0x0022000000000000);
          return dstStart + srcSize + 4;
        }
      }
    } else if (srcSize >= 8) {
      const a = load<u64>(srcStart);
      const b = load<u64>(end - 8);
      if (__packedStringShort(a, b)) {
        store<u64>(dst, a);
        store<u64>(dst + srcSize - 8, b);
        store<u16>(dstStart, 34);
        store<u16>(dst + srcSize, 34);
        return dst + srcSize + 2;
      }
    } else {
      const a = load<u32>(srcStart);
      const b = load<u32>(end - 4);
      const pair = <u64>a | (<u64>b << 32);
      const clean = PACKED_STRING_MODE == 1 ? __packedStringGp(pair) :
        !hasStringSpecial(i64x2.splat(pair));
      if (clean) {
        store<u32>(dst, a);
        store<u32>(dst + srcSize - 4, b);
        store<u16>(dstStart, 34);
        store<u16>(dst + srcSize, 34);
        return dst + srcSize + 2;
      }
    }
  }
}

function __mediumProbe(): void {
  if (PACKED_STRING_MODE == 3 && srcSize >= 16 && srcSize < 32 && !(srcSize & 1) &&
      __packedStringPage(srcStart, srcSize, dstStart)) {
    const a = load<v128>(srcStart);
    const b = load<v128>(srcStart + srcSize - 16);
    if (__packedStringMedium(a, b)) {
      const dst = dstStart + 2;
      store<v128>(dst, a);
      store<v128>(dst + srcSize - 16, b);
      store<u16>(dstStart, 34);
      store<u16>(dst + srcSize, 34);
      return dst + srcSize + 2;
    }
  }
}
`;

export function schedulePackedJsonStrings(parser: Parser, mode: PackedStringMode): boolean {
  for (const owner of parser.sources) {
    if (owner.statements.some(node =>
      (node instanceof FunctionDeclaration && helpers.has(node.name.text)) ||
      (node instanceof VariableStatement && node.declarations.some(declaration => helpers.has(declaration.name.text))),
    )) continue;
    const relevant: [string, string][] = [];
    const entries = new Map<string, FunctionDeclaration>();
    let unprintable = false;
    for (const node of owner.statements) {
      const name = node instanceof FunctionDeclaration ? node.name.text :
        node instanceof VariableStatement ? node.declarations[0]?.name.text : undefined;
      if (!name || !recognized.has(name)) continue;
      const text = buildProofText(node);
      if (text === undefined) { unprintable = true; break; }
      relevant.push([name, text]);
      if (node instanceof FunctionDeclaration) entries.set(name, node);
    }
    if (unprintable || createHash("sha256").update(JSON.stringify(relevant)).digest("hex") !== signature ||
        !hasJsonBackslash(parser, owner)) continue;

    const short = entries.get("serializeShortStringReservedAt_SIMD")?.body;
    const medium = entries.get("serializeMediumStringReservedAt_SIMD")?.body;
    if (!(short instanceof BlockStatement) || !(medium instanceof BlockStatement)) return false;
    const modeValue = mode === "gp" ? "1" : mode === "simd" ? "2" : mode === "both" ? "3" : "4";
    const source = new Source(SourceKind.User, owner.normalizedPath,
      implementation.replaceAll("PACKED_STRING_MODE", modeValue));
    const tokenizer = new Tokenizer(source);
    const previous = parser.currentSource;
    parser.currentSource = owner;
    try {
      const functions: FunctionDeclaration[] = [];
      for (let i = 0; i < 7; i++) {
        const declaration = parser.parseTopLevelStatement(tokenizer);
        if (!(declaration instanceof FunctionDeclaration)) return false;
        functions.push(declaration);
      }
      const shortDispatch = functions[5].body;
      const mediumDispatch = functions[6].body;
      if (!(shortDispatch instanceof BlockStatement) || !(mediumDispatch instanceof BlockStatement))
        return false;
      short.statements.unshift(...shortDispatch.statements);
      medium.statements.unshift(...mediumDispatch.statements);
      owner.statements.push(...functions.slice(0, 5));
      return true;
    } finally {
      parser.currentSource = previous;
    }
  }
  return false;
}

/** Keep the packed ASCII hit through the transition to the slow writer. */
export function scheduleJsonEscapeResume(parser: Parser, mode: "low" | "both"): boolean {
  for (const owner of parser.sources) {
    const declarations: [string, string][] = [];
    let suffix: FunctionDeclaration | undefined;
    let unprintable = false;
    for (const node of owner.statements) {
      const name = node instanceof FunctionDeclaration ? node.name.text :
        node instanceof VariableStatement ? node.declarations[0]?.name.text : undefined;
      if (!name || !cleanSuffixDeclarations.has(name)) continue;
      const text = buildProofText(node);
      if (text === undefined) { unprintable = true; break; }
      declarations.push([name, text]);
      if (name === "copyCleanAfterEscape" && node instanceof FunctionDeclaration) suffix = node;
    }
    if (unprintable || createHash("sha256").update(JSON.stringify(declarations)).digest("hex") !== cleanSuffixSignature ||
        !(suffix?.body instanceof BlockStatement)) continue;
    const loop = suffix.body.statements.find(node => node instanceof WhileStatement);
    if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement)) continue;
    const statements = loop.body.statements;
    const hit = statements.findIndex(node => node instanceof IfStatement);
    if (hit < 0) continue;
    // Narrowing sets a negative byte only for a conservative non-ASCII hit.
    // An ASCII hit in the first half makes the fallback return src. If only
    // the second half is dirty and it has an ASCII hit, the fallback stores
    // the first half and returns src + 16. Both loads have already completed.
    const fragment = new Source(SourceKind.User, owner.normalizedPath, `
function __jsonEscapeResume(): void {
  if (v128.any_true(special)) {
    const ascii = v128.andnot(special, i8x16.lt_s(bytes, i8x16.splat(0)));
    if (i64x2.extract_lane(ascii, 0)) return src;
    ${mode === "both" ? `
    if (end >= 32 && !i64x2.extract_lane(special, 0) && i64x2.extract_lane(ascii, 1)) {
      store<v128>(dst, first);
      return src + 16;
    }` : ""}
    break;
  }
}
`);
    const previous = parser.currentSource;
    parser.currentSource = owner;
    try {
      const replacement = parser.parseTopLevelStatement(new Tokenizer(fragment));
      if (!(replacement instanceof FunctionDeclaration) || !(replacement.body instanceof BlockStatement)) return false;
      statements.splice(hit, 1, ...replacement.body.statements);
      return true;
    } finally {
      parser.currentSource = previous;
    }
  }
  return false;
}
