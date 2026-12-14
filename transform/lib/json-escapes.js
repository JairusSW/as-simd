import { createHash } from "node:crypto";
import { ASTBuilder, BlockStatement, FunctionDeclaration, Source, Tokenizer } from "assemblyscript/dist/assemblyscript.js";
const ownedSignatures = [
    "57386859f6da3294caae712bcaad03fbe64bfcd3d15b744a27af86f1a06510d2",
    "f3141c84f8b72a90ddecf3347e4769f98177908662a196143d1495a0feef41fc",
];
const skipSignatures = [
    "4cbf1eb4fc7af8fd4088acdee5a67e350d15d92577b8ad992470ae764210ee95",
    "74244252eb921a8ff836ccac46b1be6ef41f5fdfb0f6ba04095a09c1d47ee8fd",
];
const prefix = "__asSimdJsonEscape";
const helpers = `
@inline function ${prefix}Shift(code: u16): i32 {
  // Bits 8 through 10 of code * 69 distinguish all eight short escapes.
  return ((i32(code) * 69) >>> 5) & 56;
}
@inline function ${prefix}Short(code: u16): u16 {
  const shift = ${prefix}Shift(code);
  const expected = u8(0x74726e2f6662225c >> shift);
  return expected == code ? u8(0x090d0a2f0c08225c >> shift) : 0;
}
@inline function ${prefix}Valid(code: u16): bool {
  return u8(0x74726e2f6662225c >> ${prefix}Shift(code)) == code;
}
@inline function ${prefix}Hex(ptr: usize): i32 {
  const word = load<u64>(ptr, 2);
  const top: u64 = 0x8000800080008000;
  if (word & top) return -1;
  // A guard bit makes each subtraction independent of neighboring units.
  // The two subtractions disagree at the guard bit only inside the range.
  const raw = word | top;
  const lower = raw | 0x0020002000200020;
  const digits = (raw - 0x0030003000300030) ^ (raw - 0x003a003a003a003a);
  const letters = ((lower - 0x0061006100610061) ^ (lower - 0x0067006700670067)) & top;
  if (((digits | letters) & top) != top) return -1;
  const nibbles = (word & 0x000f000f000f000f) + (letters >> 15) * 9;
  // Gather the four nibbles in text order into the highest 16 bits.
  return u16((nibbles * 0x1000010000100001) >> 48);
}
`;
function matches(body, signatures) {
    return signatures.includes(createHash("sha256").update(body).digest("hex"));
}
export function scheduleJsonEscapes(parser) {
    for (const owner of parser.sources) {
        if (!owner.normalizedPath.endsWith("/assembly/deserialize/cursor.ts") || owner.text.includes(prefix))
            continue;
        const get = (name) => owner.statements.find((stmt) => stmt instanceof FunctionDeclaration && stmt.name.text === name);
        const owned = get("stringCursor"), skip = get("skipCursorString"), escape = get("skipCursorStringEscape");
        const hex = get("hex"), digit = get("digit"), scan = get("plainStringEnd");
        if (!owned || !skip || !escape || !hex || !digit || !scan)
            continue;
        const ownedText = ASTBuilder.build(owned), skipText = ASTBuilder.build(skip), escapeText = ASTBuilder.build(escape);
        if (!matches(ownedText, ownedSignatures) || !matches(skipText, skipSignatures) ||
            !matches(escapeText, ["02fe053f2371e22d0a7487d631bd65822513f061746298dd5a77cfe5d76ca102"]) ||
            !matches(ASTBuilder.build(scan), ["dbe911719b2d98c5d203a37f3fe1b86975f6d3bc49de194bae2c875c91882d1e"]) ||
            !matches(ASTBuilder.build(hex), ["830abc7de888d360a5f8f6eb058a1e87dcff2601422858c9677f1c127c4e7663"]) ||
            !matches(ASTBuilder.build(digit), ["bd3bd5265cddbb75a05320cce910e4ecdb88960d1ea95fd7a0f4ff74f257bfcf"]))
            continue;
        const hexLoads = "(hex(load<u16>(ptr, 2)) | hex(load<u16>(ptr, 4)) | hex(load<u16>(ptr, 6)) | hex(load<u16>(ptr, 8)))";
        const decodeOwned = ownedText
            .replace(/const a = hex\(load<u16>\(ptr, 2\)\);[\s\S]+?decoded = <u16>\(\(a << 12\) \| \(b << 8\) \| \(c << 4\) \| d\);/, `const value = ${prefix}Hex(ptr);
         if (value < 0) break;
         decoded = u16(value);`)
            .replace(/if \(escape == 34 \|\| escape == 92 \|\| escape == 47\) decoded = escape;[\s\S]+?else break;/, `decoded = ${prefix}Short(escape);
         if (!decoded) break;`)
            .replace("let ptr = payload;", "let ptr = payload; let knownEscape = false;")
            .replace("if (event < 32) return 0;", `if (event < 32) return 0;
         knownEscape = JSON_MODE == JSONMode.SIMD && event == 92 && end <= 0xffffffdf && u64(end) <= (u64(memory.size()) << 16);`)
            .replace("    ptr = JSON_MODE == JSONMode.SWAR && materialize ?", "    if (!knownEscape) ptr = JSON_MODE == JSONMode.SWAR && materialize ?")
            .replace("    if (materialize && escaped) copyRun(run, ptr);", "    knownEscape = false; if (materialize && escaped) copyRun(run, ptr);");
        const decodeEscape = escapeText.replace(hexLoads, `${prefix}Hex(ptr)`)
            .replace(/if \(escape != 34[^\n]+return 0;/, `if (!${prefix}Valid(escape)) return 0;`);
        const discardRuns = skipText.replace("if (!ptr) return 0;", `if (!ptr) return 0;
      if (JSON_MODE == JSONMode.SIMD && !isBoolean<Table>() &&
          ptr <= end && end - ptr >= 4 && end <= 0xffffffdf && u64(end) <= (u64(memory.size()) << 16)) {
        do {
          const pair = load<u32>(ptr);
          if (u16(pair) != 92 || !${prefix}Valid(u16(pair >> 16))) break;
          ptr += 4;
        } while (end - ptr >= 4);
      }`);
        const previous = parser.currentSource;
        parser.currentSource = owner;
        try {
            const source = new Source(0, owner.normalizedPath, helpers + decodeOwned + decodeEscape + discardRuns);
            const tokenizer = new Tokenizer(source);
            const functions = [];
            for (let i = 0; i < 7; ++i) {
                const fn = parser.parseTopLevelStatement(tokenizer);
                if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement))
                    return false;
                functions.push(fn);
            }
            const originals = [owned, escape, skip];
            for (const [i, original] of originals.entries()) {
                if (functions[i + 4].name.text !== original.name.text)
                    return false;
            }
            for (const [i, original] of originals.entries())
                original.body = functions[i + 4].body;
            owner.statements.push(...functions.slice(0, 4));
            return true;
        }
        finally {
            parser.currentSource = previous;
        }
    }
    return false;
}
