import { createHash } from "node:crypto";
import { ASTBuilder, BlockStatement, DoStatement, FunctionDeclaration, ImportStatement, Source, Tokenizer, VariableStatement, } from "assemblyscript/dist/assemblyscript.js";
const range = "serializeStringRangeReservedAt_SIMD";
const medium = "serializeMediumStringReservedAt_SIMD";
const suffix = "/serialize/simd/string.ts";
const relevant = new Set([
    range, medium, "copyCleanUnicode", "hasStringSpecial",
    "SPLAT_0022", "SPLAT_005C", "SPLAT_0020", "SPLAT_FFD8", "SURROGATE_MASK", "SURROGATE_BASE",
    "SURROGATE_LOW_BOUND", "BYTE_QUOTE", "BYTE_BACKSLASH", "BYTE_SPACE",
]);
const signature = "7639e305f329169f0cae7b262f53ed6dc035513c2262a1923e76df0de8b96502";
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
export function lowerJsonStringWords(parser, schedule) {
    for (const source of parser.sources) {
        if (!source.normalizedPath.endsWith(suffix))
            continue;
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
        const delimiterPath = source.normalizedPath.slice(0, -suffix.length) + "/custom/chars.ts";
        const chars = parser.sources.find(owner => owner.normalizedPath === delimiterPath);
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
            const statements = (text) => {
                const declaration = parser.parseTopLevelStatement(parse(text));
                return declaration instanceof FunctionDeclaration && declaration.body instanceof BlockStatement
                    ? declaration.body.statements : undefined;
            };
            const mediumStatements = statements(cleanEntry.replace("JSON_WORD_ENTRY", "srcSize >= 16 && srcSize < 32"));
            const entryStatements = schedule === "stream" ? [] : statements(cleanEntry.replace("JSON_WORD_ENTRY", "true"));
            const loopStatements = schedule === "clean" ? [] : statements(rangePrefix);
            if (!mediumStatements || !entryStatements || !loopStatements)
                return false;
            mediumBody.statements.unshift(...mediumStatements);
            rangeBody.statements.unshift(...entryStatements);
            if (loopStatements.length)
                loop.body.statements.splice(1, 2, ...loopStatements);
            source.statements.push(...parsed);
            return true;
        }
        finally {
            parser.currentSource = previous;
        }
    }
    return false;
}
