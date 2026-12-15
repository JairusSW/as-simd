import { createHash } from "node:crypto";
import { ASTBuilder, BlockStatement, Feature, FunctionDeclaration, Source, SourceKind, Tokenizer }
  from "assemblyscript/dist/assemblyscript.js";
import { Transform } from "assemblyscript/dist/transform.js";

const rangeSourceHash = "916d11f8f3c6b8bab2c91f12f70b79380d27995e0e15f18f6bb21effad9411fb";
const looseRangeSourceHash = "f3f07beeb0e2db683cfe83c473e7433bdc5d66acc1d9fc7ab287dcff9b87a16f";
const digitSourceHash = "9cc936b09c2e5a6a3d37c6e343df99b11ef606e59b8e3c9b0e4b98ad855690d7";
const spaceSourceHash = "216f69d48fcda6922eb29c2845f54723e31fccaaffcecf611aa198a1ce4c39ca";
const rangePath = "/assembly/serialize/index/source-range.ts";
const scanDigitsPath = "/assembly/util/scanDigits.ts";
const hash = (source) => createHash("sha256").update(source.text).digest("hex");
const loopStart = "  while (ptr < end) {";

function vectorPrefix(schedule, loose) {
  const signed = schedule === "signed";
  const digits = "const digits = i8x16.lt_u(i8x16.sub(bytes, i8x16.splat(48)), i8x16.splat(10));";
  return `
  const __asSimdSourceRangeInBounds = u64(end) <= (u64(memory.size()) << 16);
  while (ptr < end) {
    if (__asSimdSourceRangeInBounds && end - ptr >= 32) {
      const first = v128.load(ptr);
      const last = v128.load(ptr, 16);
      // Signed saturation preserves ASCII and cannot make non-ASCII a marker.
      const bytes = i8x16.narrow_i16x8_s(first, last);
      ${signed ? `
      // Only allow a minus when its following digit cannot make negative zero.
      // A minus in the last lane has no proven following digit in this tile.
      const minus = i8x16.eq(bytes, i8x16.splat(45));
      const following = i8x16.shuffle(bytes, i8x16.splat(0), 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);
      const nonzero = i8x16.lt_u(i8x16.sub(following, i8x16.splat(49)), i8x16.splat(9));
      ` : ""}
      ${loose ? `
      ${digits}
      // The loose formatter can skip an entire malformed number token.
      // Limit separators to characters that terminate those tokens.
      const comma = i8x16.eq(bytes, i8x16.splat(44));
      const space = i8x16.eq(bytes, i8x16.splat(32));
      const closer = i8x16.eq(v128.and(bytes, i8x16.splat(-33)), i8x16.splat(93));
      const delimiters = v128.or(comma, v128.or(space, closer));
      const allowed = v128.or(delimiters, ${signed ? "v128.or(digits, v128.and(minus, nonzero))" : "digits"});
      const special = v128.not(allowed);
      ` : `
      const quote = i8x16.eq(bytes, i8x16.splat(34));
      const minusOrDot = ${signed ? "v128.or(v128.andnot(minus, nonzero), i8x16.eq(bytes, i8x16.splat(46)))" :
        "i8x16.le_u(i8x16.sub(bytes, i8x16.splat(45)), i8x16.splat(1))"};
      const exponent = i8x16.eq(v128.or(bytes, i8x16.splat(32)), i8x16.splat(101));
      const special = v128.or(quote, v128.or(minusOrDot, exponent));
      `}
      ${schedule === "1" ? "" : `
      if (!v128.any_true(special) && u32(i8x16.extract_lane_u(bytes, 15) - 48) > 9) {
        ptr += 32;
        continue;
      }
      `}
      const markers = u32(i8x16.bitmask(special));
      const beforeMarker = (u32(1) << ctz<u32>(markers | 0x10000)) - 1;
      ${loose ? "" : digits}
      // Do not consume digits leading into a decimal point or exponent,
      // including a suffix that starts in the next window.
      const separators = beforeMarker & ${loose ? "u32(i8x16.bitmask(delimiters))" :
        `~u32(i8x16.bitmask(${signed ? "v128.or(digits, minus)" : "digits"}))`};
      if (separators) {
        ptr += usize(32 - clz<u32>(separators)) << 1;
        continue;
      }
    }
`;
}

/** Batch the no-rewrite prefix of a retained JSON source slice. */
function scheduleJsonSourceRanges(parser, schedule) {
  let changed = false;
  for (const owner of parser.sources) {
    if (!owner.normalizedPath.endsWith(rangePath)) continue;
    const ownerHash = hash(owner);
    const loose = ownerHash === looseRangeSourceHash;
    if (!loose && ownerHash !== rangeSourceHash) continue;
    const packagePath = owner.normalizedPath.slice(0, -rangePath.length);
    const digits = parser.sources.find(source => source.normalizedPath === packagePath + scanDigitsPath);
    if (!digits || hash(digits) !== digitSourceHash) continue;
    if (loose) {
      const space = parser.sources.find(source => source.normalizedPath === packagePath + "/assembly/util/isSpace.ts");
      if (!space || hash(space) !== spaceSourceHash) continue;
    }
    const writer = owner.statements.find(stmt => stmt instanceof FunctionDeclaration && stmt.name.text === "serializeSourceRange");
    if (!(writer instanceof FunctionDeclaration) || !(writer.body instanceof BlockStatement)) continue;
    const text = ASTBuilder.build(writer);
    if (!text.includes(loopStart)) continue;
    const source = new Source(SourceKind.User, owner.normalizedPath, text.replace(loopStart, vectorPrefix(schedule, loose)));
    const previous = parser.currentSource;
    parser.currentSource = owner;
    try {
      const replacement = parser.parseTopLevelStatement(new Tokenizer(source));
      if (!(replacement instanceof FunctionDeclaration) || !(replacement.body instanceof BlockStatement)) continue;
      writer.body = replacement.body;
      changed = true;
    } finally {
      parser.currentSource = previous;
    }
  }
  return changed;
}

export default class RetainedSourceExperiment extends Transform {
  afterParse(parser) {
    const schedule = process.env.AS_SIMD_JSON_RAW_RANGES;
    if (schedule !== "1" && schedule !== "fast" && schedule !== "signed") return;
    const { options } = this.program;
    const safeMemory = !options.isWasm64 && !options.sharedMemory && !options.globalAliases?.size &&
      !options.hasFeature(Feature.Memory64) && !options.hasFeature(Feature.Threads) &&
      !options.hasFeature(Feature.SharedEverything);
    if (safeMemory && options.hasFeature(Feature.Simd) && scheduleJsonSourceRanges(parser, schedule) &&
        process.env.AS_SIMD_OPTIMIZE_DEBUG === "1")
      console.error("[as-simd] batched retained JSON source ranges");
  }
}
