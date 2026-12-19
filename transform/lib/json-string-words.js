import { createHash } from "node:crypto";
import { ASTBuilder, BlockStatement, DoStatement, FunctionDeclaration, ImportStatement, Source, Tokenizer, VariableStatement, } from "assemblyscript/dist/assemblyscript.js";
import { cleanCopyRuns, lowerCleanCopy } from "./clean-copy-runs.js";
const range = "serializeStringRangeReservedAt_SIMD";
const medium = "serializeMediumStringReservedAt_SIMD";
const relevant = new Set([
    range, medium, "copyCleanUnicode", "copyCleanAfterEscape", "hasStringSpecial",
    "SPLAT_0022", "SPLAT_005C", "SPLAT_0020", "SPLAT_FFD8", "SURROGATE_MASK", "SURROGATE_BASE",
    "SURROGATE_LOW_BOUND", "BYTE_QUOTE", "BYTE_BACKSLASH", "BYTE_SPACE",
]);
const signature = "5c38eb1b797c8d6e3542ad791285cee01e208e6893390dbda08cc3f77b4f8a27";
const helpers = `
@inline function __jsonWordZero(word: u64): u64 {
  return (word - 0x0001000100010001) & ~word;
}

@inline function __jsonWordEvents(word: u64): u64 {
  const high: u64 = 0x8000800080008000;
  const controls = ~((word | high) - 0x0020002000200020);
  const quote = __jsonWordZero(word ^ 0x0022002200220022);
  const slash = __jsonWordZero(word ^ 0x005c005c005c005c);
  return (controls | quote | slash) & high;
}

@inline function __jsonWordClean(word: u64): bool {
  const surrogate = __jsonWordZero((word ^ 0xd800d800d800d800) & 0xf800f800f800f800);
  return (__jsonWordEvents(word) | (surrogate & 0x8000800080008000)) == 0;
}

function __jsonWordCopyClean(src: usize, size: u32, dst: usize): usize {
  if (size < 8 || (size & 1)) return 0;
  const end = <u64>src + size;
  const finish = <u64>dst + size + 4;
  const limit = <u64>memory.size() << 16;
  if (end < 32 || end > limit || end > u32.MAX_VALUE || finish > limit ||
      finish > u32.MAX_VALUE || !(end <= dst || finish <= src)) return 0;
  const tail = <usize>end - 8;
  let ptr = src;
  while (ptr <= tail) {
    if (!__jsonWordClean(load<u64>(ptr))) return 0;
    ptr += 8;
  }
  if (ptr < end && !__jsonWordClean(load<u64>(tail))) return 0;
  memory.copy(dst + 2, src, size);
  store<u16>(dst, 34);
  store<u16>(<usize>finish - 2, 34);
  return <usize>finish;
}

@inline function __jsonStoreWordPair(dst: usize, a: u64, b: u64, c: u64, d: u64): void {
  // Check the upper half of each original v128 store before writing its lower half.
  store<u64>(dst, b, 8);
  store<u64>(dst, a);
  store<u64>(dst, d, 24);
  store<u64>(dst, c, 16);
}

@inline function __jsonWordPairEvents(a: u64, b: u64, c: u64, d: u64): bool {
  return (((a | b | c | d) & 0x8000800080008000) |
    __jsonWordEvents(a) | __jsonWordEvents(b) | __jsonWordEvents(c) | __jsonWordEvents(d)) != 0;
}
`;
const cleanEntry = `function __jsonWordEntry(): void {
  const cleanEnd = JSON_WORD_ENTRY ? __jsonWordCopyClean(srcStart, srcSize, dstStart) : 0;
  if (cleanEnd) return cleanEnd;
}`;
const prefixCopy = `
function __jsonWordCopyPrefix(src: usize, size: u32, dst: usize): u32 {
  if (size < 32 || (size & 1)) return 0;
  const end = <u64>src + size;
  const finish = <u64>dst + size + 4;
  const limit = <u64>memory.size() << 16;
  if (end > limit || end > u32.MAX_VALUE || finish > limit ||
      finish > u32.MAX_VALUE || !(end <= dst || finish <= src)) return 0;
  let copied: u32 = 0;
  while (size - copied >= 32) {
    const a = load<u64>(src + copied);
    const b = load<u64>(src + copied, 8);
    const c = load<u64>(src + copied, 16);
    const d = load<u64>(src + copied, 24);
    if (__jsonWordPairEvents(a, b, c, d)) return copied;
    __jsonStoreWordPair(dst + 2 + copied, a, b, c, d);
    copied += 32;
  }
  if (copied != size) {
    let tail = copied;
    while (size - tail >= 8) {
      if (!__jsonWordClean(load<u64>(src + tail))) return copied;
      tail += 8;
    }
    if (tail < size && !__jsonWordClean(load<u64>(src + size - 8))) return copied;
    memory.copy(dst + 2 + copied, src + copied, size - copied);
  }
  return size;
}
`;
const prefixEntry = `function __jsonWordPrefixEntry(): void {
  const copied = __jsonWordCopyPrefix(srcStart, srcSize, dstStart);
  if (copied != 0) {
    srcStart += copied;
    dst += copied;
    if (srcStart == srcEnd) {
      store<u16>(dstStart, 34);
      store<u16>(dst, 34);
      return dst + 2;
    }
  }
}`;
const rangePrefix = `function __jsonWordRange(): void {
  while (srcStart <= srcEnd32Fast) {
    const a = load<u64>(srcStart);
    const b = load<u64>(srcStart, 8);
    const c = load<u64>(srcStart, 16);
    const d = load<u64>(srcStart, 24);
    __jsonStoreWordPair(dst, a, b, c, d);
    if (__jsonWordPairEvents(a, b, c, d)) break;
    srcStart += 32;
    dst += 32;
  }
  if (srcStart > srcEnd32Fast && srcStart < srcEnd && srcSize >= 32) {
    const a = load<u64>(srcEnd - 32);
    const b = load<u64>(srcEnd - 24);
    const c = load<u64>(srcEnd - 16);
    const d = load<u64>(srcEnd - 8);
    if (!__jsonWordPairEvents(a, b, c, d)) {
      const tailDst = dstStart + 2 + srcSize - 32;
      __jsonStoreWordPair(tailDst, a, b, c, d);
      store<u16>(dstStart, 34);
      store<u16>(tailDst + 32, 34);
      return tailDst + 34;
    }
  }
}`;
const escapeHelpers = `
@inline function __jsonWordZeroLanes(word: u64): u64 {
  return ~(word | ((word & 0x7fff7fff7fff7fff) + 0x7fff7fff7fff7fff)) & 0x8000800080008000;
}

@inline function __jsonWordAsciiEvents(word: u64): u64 {
  const high: u64 = 0x8000800080008000;
  const controls = ~(((word | high) - 0x0020002000200020) | word) & high;
  return controls | __jsonWordZeroLanes(word ^ 0x0022002200220022) |
    __jsonWordZeroLanes(word ^ 0x005c005c005c005c);
}

@inline function __jsonWordUnicodeEvents(word: u64): u64 {
  return __jsonWordAsciiEvents(word) |
    __jsonWordZeroLanes((word ^ 0xd800d800d800d800) & 0xf800f800f800f800);
}

@inline function __jsonWordByteMarkers(high: u64): i32 {
  return <i32>((((high >> 15) * 0x0001000400100040) >> 48) & 0x55);
}

@inline function __jsonWordEscapeMask(word: u64): i32 {
  const high: u64 = 0x8000800080008000;
  const unicode = word & high & ((word | high) - 0x5800580058005800);
  return __jsonWordByteMarkers(__jsonWordAsciiEvents(word)) | (__jsonWordByteMarkers(unicode) << 1);
}
`;
function escapeLoop(loop) {
    const body = loop.indexOf("  if (mask == 0)");
    if (body < 0)
        return;
    const packed = loop.slice(body)
        .replaceAll("store<v128>(bs.offset, block);", "store<u64>(bs.offset, blockHi, 8); store<u64>(bs.offset, blockLo);")
        .replace(/store<v128>\(dstIdx, load<v128>\(srcIdx, (1|2)\), (4|12)\);/g, (_, from, to) => `const suffixLo = load<u64>(srcIdx, ${from}); const suffixHi = load<u64>(srcIdx, ${Number(from) + 8});
       store<u64>(dstIdx, suffixHi, ${Number(to) + 8}); store<u64>(dstIdx, suffixLo, ${to});`);
    if (packed.includes("v128"))
        return;
    return `function __jsonWordEscape(): void {
    while (srcStart < srcEnd16) {
      const blockLo = load<u64>(srcStart);
      const blockHi = load<u64>(srcStart, 8);
      let mask = __jsonWordEscapeMask(blockLo) | (__jsonWordEscapeMask(blockHi) << 8);
      ${packed}
  }`;
}
function copyPrefix(unicode, shortLoop) {
    const events = unicode
        ? "__jsonWordUnicodeEvents(a) | __jsonWordUnicodeEvents(b) | __jsonWordUnicodeEvents(c) | __jsonWordUnicodeEvents(d)"
        : "__jsonWordPairEvents(a, b, c, d)";
    const loop = `
    while (src <= end32) {
      const a = load<u64>(src);
      const b = load<u64>(src, 8);
      const c = load<u64>(src, 16);
      const d = load<u64>(src, 24);
      if (${events}) break;
      __jsonStoreWordPair(dst, a, b, c, d);
      src += 32;
      dst += 32;
    }`;
    const body = shortLoop === undefined ? loop :
        `if (src <= end && end - src >= 64) { ${loop} } else { ${shortLoop} }`;
    return `function __jsonWordCopy(): void { ${body} }`;
}
const schedules = ["clean", "stream", "hybrid", "escape", "escape-mask", "escape-copy",
    "escape-resume", "escape-unicode", "escape-tiered", "escape-prefix"];
export function isJsonStringWordSchedule(schedule) {
    return schedules.some(candidate => candidate === schedule);
}
export function lowerJsonStringWords(parser, schedule, bulkCopies) {
    const prefix = schedule === "escape-prefix";
    const tiered = schedule === "escape-tiered" || prefix;
    const packedMask = schedule === "escape" || schedule === "escape-mask" ||
        schedule === "escape-resume" || schedule === "escape-unicode" || tiered;
    const packedUnicode = schedule === "escape" || schedule === "escape-copy" ||
        schedule === "escape-unicode" || tiered;
    const packedResume = schedule === "escape" || schedule === "escape-copy" ||
        schedule === "escape-resume" || tiered;
    const copies = packedUnicode || packedResume ? [...cleanCopyRuns(parser)] : [];
    const replaced = new Set();
    const byLoop = new Map(copies.map(({ plan }) => [plan.loop, plan]));
    let changed = false;
    for (const source of parser.sources) {
        const declarations = new Map();
        const definitions = [];
        for (const node of source.statements) {
            const name = node instanceof FunctionDeclaration ? node.name.text :
                node instanceof VariableStatement ? node.declarations[0]?.name.text : undefined;
            if (name?.startsWith("__jsonWord") || name === "__jsonStoreWordPair") {
                definitions.length = 0;
                break;
            }
            if (node instanceof ImportStatement || (name && relevant.has(name)))
                definitions.push(ASTBuilder.build(node));
            if (node instanceof FunctionDeclaration)
                declarations.set(node.name.text, node);
        }
        if (createHash("sha256").update(JSON.stringify(definitions)).digest("hex") !== signature)
            continue;
        const delimiterImport = source.statements.find((node) => node instanceof ImportStatement &&
            node.path.value === "../../custom/chars" &&
            !!node.declarations?.some(declaration => declaration.name.text === "BACK_SLASH"));
        const chars = parser.sources.find(owner => owner.internalPath === delimiterImport?.internalPath);
        if (!chars?.statements.some(node => node instanceof VariableStatement &&
            ASTBuilder.build(node) === "export const BACK_SLASH = 92"))
            continue;
        const rangeBody = declarations.get(range)?.body;
        const mediumBody = declarations.get(medium)?.body;
        if (!(rangeBody instanceof BlockStatement) || !(mediumBody instanceof BlockStatement))
            continue;
        const loop = rangeBody.statements[2];
        if (!(loop instanceof DoStatement) || !(loop.body instanceof BlockStatement))
            continue;
        const previous = parser.currentSource;
        parser.currentSource = source;
        try {
            const parse = (text) => new Tokenizer(new Source(0, source.normalizedPath, text));
            const tokenizer = parse(helpers);
            const parsed = [];
            for (let i = 0; i < 6; i++) {
                const node = parser.parseTopLevelStatement(tokenizer);
                if (!(node instanceof FunctionDeclaration))
                    return false;
                parsed.push(node);
            }
            if (prefix) {
                const helper = parser.parseTopLevelStatement(parse(prefixCopy));
                if (!(helper instanceof FunctionDeclaration))
                    return false;
                parsed.push(helper);
            }
            const statements = (text) => {
                const declaration = parser.parseTopLevelStatement(parse(text));
                return declaration instanceof FunctionDeclaration && declaration.body instanceof BlockStatement
                    ? declaration.body.statements : undefined;
            };
            const mediumStatements = statements(cleanEntry.replace("JSON_WORD_ENTRY", "srcSize >= 16 && srcSize < 32"));
            const entryStatements = schedule === "stream" ? [] :
                statements(cleanEntry.replace("JSON_WORD_ENTRY", prefix ? "srcSize < 32" : "true"));
            const prefixStatements = prefix ? statements(prefixEntry) : [];
            const loopStatements = schedule === "clean" ? [] : statements(rangePrefix);
            if (!mediumStatements || !entryStatements || !prefixStatements || !loopStatements)
                return false;
            if (packedMask || packedUnicode || packedResume) {
                const unicode = declarations.get("copyCleanUnicode")?.body;
                const afterEscape = declarations.get("copyCleanAfterEscape")?.body;
                if (!(unicode instanceof BlockStatement) || !(afterEscape instanceof BlockStatement))
                    return false;
                const escape = escapeLoop(ASTBuilder.build(rangeBody.statements[6]));
                const replacement = escape && statements(escape);
                const unicodeLoop = statements(copyPrefix(true));
                const shortLoop = tiered ? ASTBuilder.build(afterEscape.statements[1]) : undefined;
                const escapedLoop = statements(copyPrefix(false, shortLoop));
                if (!replacement || !unicodeLoop || !escapedLoop)
                    return false;
                const tokenizer = parse(escapeHelpers);
                for (let i = 0; i < 5; i++) {
                    const node = parser.parseTopLevelStatement(tokenizer);
                    if (!(node instanceof FunctionDeclaration))
                        return false;
                    parsed.push(node);
                }
                if (packedMask)
                    rangeBody.statements.splice(6, 1, ...replacement);
                const unicodeCopy = byLoop.get(unicode.statements[1]);
                const resumeCopy = byLoop.get(afterEscape.statements[1]);
                if (packedUnicode && unicodeCopy && !unicodeCopy.signed && unicodeCopy.reject) {
                    unicode.statements.splice(1, 1, ...unicodeLoop);
                    replaced.add(unicodeCopy.loop);
                }
                if (packedResume && resumeCopy?.signed && !resumeCopy.reject) {
                    afterEscape.statements.splice(1, 1, ...escapedLoop);
                    replaced.add(resumeCopy.loop);
                }
            }
            mediumBody.statements.unshift(...mediumStatements);
            rangeBody.statements.splice(2, 0, ...prefixStatements);
            rangeBody.statements.unshift(...entryStatements);
            if (loopStatements.length)
                loop.body.statements.splice(1, 2, ...loopStatements);
            source.statements.push(...parsed);
            changed = true;
        }
        finally {
            parser.currentSource = previous;
        }
    }
    for (const { owner, body, plan, bound } of copies) {
        if (replaced.has(plan.loop) || (plan.signed ? !packedResume : !packedUnicode))
            continue;
        changed = lowerCleanCopy(parser, owner, plan, body, bulkCopies ? bound : undefined, bulkCopies) || changed;
    }
    return changed;
}
