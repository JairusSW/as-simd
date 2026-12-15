import { createHash } from "node:crypto";
import { ASTBuilder, BlockStatement, FunctionDeclaration, Source, Tokenizer } from "assemblyscript/dist/assemblyscript.js";
const rangeSourceHash = "916d11f8f3c6b8bab2c91f12f70b79380d27995e0e15f18f6bb21effad9411fb";
const digitSourceHash = "9cc936b09c2e5a6a3d37c6e343df99b11ef606e59b8e3c9b0e4b98ad855690d7";
const rangePath = "/assembly/serialize/index/source-range.ts";
const scanDigitsPath = "/assembly/util/scanDigits.ts";
const hash = (source) => createHash("sha256").update(source.text).digest("hex");
const loopStart = "  while (ptr < end) {";
const vectorPrefix = `
  const __asSimdSourceRangeInBounds = u64(end) <= (u64(memory.size()) << 16);
  while (ptr < end) {
    if (__asSimdSourceRangeInBounds && end - ptr >= 32) {
      const first = v128.load(ptr);
      const last = v128.load(ptr, 16);
      // Signed saturation preserves ASCII and cannot make non-ASCII a marker.
      const bytes = i8x16.narrow_i16x8_s(first, last);
      const quote = i8x16.eq(bytes, i8x16.splat(34));
      const minusOrDot = i8x16.le_u(i8x16.sub(bytes, i8x16.splat(45)), i8x16.splat(1));
      const exponent = i8x16.eq(v128.or(bytes, i8x16.splat(32)), i8x16.splat(101));
      const markers = u32(i8x16.bitmask(v128.or(quote, v128.or(minusOrDot, exponent))));
      const beforeMarker = (u32(1) << ctz<u32>(markers | 0x10000)) - 1;
      const digits = u32(i8x16.bitmask(i8x16.lt_u(i8x16.sub(bytes, i8x16.splat(48)), i8x16.splat(10))));
      // Do not consume digits leading into a decimal point or exponent,
      // including a suffix that starts in the next window.
      const separators = beforeMarker & ~digits;
      if (separators) {
        ptr += usize(32 - clz<u32>(separators)) << 1;
        continue;
      }
    }
`;
export function scheduleJsonSourceRanges(parser) {
    let changed = false;
    for (const owner of parser.sources) {
        if (!owner.normalizedPath.endsWith(rangePath) || hash(owner) !== rangeSourceHash)
            continue;
        const scanPath = owner.normalizedPath.slice(0, -rangePath.length) + scanDigitsPath;
        const digits = parser.sources.find(source => source.normalizedPath === scanPath);
        if (!digits || hash(digits) !== digitSourceHash)
            continue;
        const writer = owner.statements.find(stmt => stmt instanceof FunctionDeclaration && stmt.name.text === "serializeSourceRange");
        if (!(writer instanceof FunctionDeclaration) || !(writer.body instanceof BlockStatement))
            continue;
        const text = ASTBuilder.build(writer);
        if (!text.includes(loopStart))
            continue;
        const source = new Source(0, owner.normalizedPath, text.replace(loopStart, vectorPrefix));
        const previous = parser.currentSource;
        parser.currentSource = owner;
        try {
            const replacement = parser.parseTopLevelStatement(new Tokenizer(source));
            if (!(replacement instanceof FunctionDeclaration) || !(replacement.body instanceof BlockStatement))
                continue;
            writer.body = replacement.body;
            changed = true;
        }
        finally {
            parser.currentSource = previous;
        }
    }
    return changed;
}
