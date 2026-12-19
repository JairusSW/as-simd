import { createHash } from "node:crypto";
import { BlockStatement, FunctionDeclaration, NamespaceDeclaration, Source, Tokenizer } from "assemblyscript/dist/assemblyscript.js";
import { hexWordBody } from "./hex-quartets.js";
import { buildProofText } from "./source-tree.js";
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
  const word = load<u64>(ptr, 2);${hexWordBody(false)}
}
`;
const appendRun = `
@inline function ${prefix}AppendRun(ptr: usize, end: usize, limit: u64): usize {
  let output = bs.offset;
  // The caller validated the entire input span. Across a run, the
  // writer is either past the input or stays behind consumed bytes.
  if (output > ptr && output < end) return ptr;
  const offset = output - bs.buffer;
  if (output < bs.buffer || offset > bs.bufferSize || u64(output) >= limit) return ptr;
  let room = min<u64>(u64(bs.bufferSize - offset), limit - u64(output));
  while (room >= 2 && end - ptr >= 4) {
    const pair = load<u32>(ptr);
    if (u16(pair) != 92) break;
    const escape = u16(pair >> 16);
    let decoded: u16;
    if (escape == 117) {
      if (end - ptr < 12) break;
      const value = ${prefix}Hex(ptr + 2);
      if (value < 0) break;
      decoded = u16(value);
      ptr += 12;
    } else {
      decoded = ${prefix}Short(escape);
      if (!decoded) break;
      ptr += 4;
    }
    store<u16>(output, decoded);
    output += 2;
    room -= 2;
  }
  bs.offset = output;
  return ptr;
}
`;
function matches(body, signatures) {
    return body !== undefined && signatures.includes(createHash("sha256").update(body).digest("hex"));
}
function canReuseScratchCapacity(parser, owner) {
    const slash = owner.normalizedPath.lastIndexOf("/assembly/deserialize/");
    const path = owner.normalizedPath.slice(0, slash) + "/lib/as-bs.ts";
    const buffer = parser.sources.find(source => source.normalizedPath === path);
    const namespace = buffer?.statements.find(node => node instanceof NamespaceDeclaration && node.name.text === "bs");
    if (!(namespace instanceof NamespaceDeclaration))
        return false;
    const ensure = namespace.members.find(node => node instanceof FunctionDeclaration && node.name.text === "ensureSize");
    const reserve = namespace.members.find(node => node instanceof FunctionDeclaration && node.name.text === "reserve");
    return !!ensure && !!reserve &&
        matches(buildProofText(ensure), ["f5776172476abbd25a04155c897f5cfcad7d4bf93ba4ae142373518241627a97"]) &&
        matches(buildProofText(reserve), ["123bd89a97f8aa6f710789e0babd97d28219a61e75d1701832271835d3556d79"]);
}
export function scheduleJsonEscapes(parser, batchOwned = false) {
    for (const owner of parser.sources) {
        if (!owner.normalizedPath.endsWith("/assembly/deserialize/cursor.ts") || owner.text.includes(prefix))
            continue;
        const get = (name) => owner.statements.find((stmt) => stmt instanceof FunctionDeclaration && stmt.name.text === name);
        const owned = get("stringCursor"), skip = get("skipCursorString"), escape = get("skipCursorStringEscape");
        const hex = get("hex"), digit = get("digit"), scan = get("plainStringEnd");
        if (!owned || !skip || !escape || !hex || !digit || !scan)
            continue;
        const ownedText = buildProofText(owned), skipText = buildProofText(skip), escapeText = buildProofText(escape);
        if (ownedText === undefined || skipText === undefined || escapeText === undefined)
            continue;
        if (!matches(ownedText, ownedSignatures) || !matches(skipText, skipSignatures) ||
            !matches(escapeText, ["02fe053f2371e22d0a7487d631bd65822513f061746298dd5a77cfe5d76ca102"]) ||
            !matches(buildProofText(scan), ["dbe911719b2d98c5d203a37f3fe1b86975f6d3bc49de194bae2c875c91882d1e"]) ||
            !matches(buildProofText(hex), ["830abc7de888d360a5f8f6eb058a1e87dcff2601422858c9677f1c127c4e7663"]) ||
            !matches(buildProofText(digit), ["bd3bd5265cddbb75a05320cce910e4ecdb88960d1ea95fd7a0f4ff74f257bfcf"]))
            continue;
        const hexLoads = "(hex(load<u16>(ptr, 2)) | hex(load<u16>(ptr, 4)) | hex(load<u16>(ptr, 6)) | hex(load<u16>(ptr, 8)))";
        if (batchOwned && !canReuseScratchCapacity(parser, owner))
            continue;
        let decodeOwned = ownedText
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
        if (batchOwned) {
            decodeOwned = decodeOwned
                .replace("let knownEscape = false;", "let knownEscape = false; let escapeLimit: u64 = 0;")
                .replace("knownEscape = JSON_MODE == JSONMode.SIMD && event == 92 && end <= 0xffffffdf && u64(end) <= (u64(memory.size()) << 16);", `if (JSON_MODE == JSONMode.SIMD && event == 92 && end <= 0xffffffdf) {
             const limit = u64(memory.size()) << 16;
             if (u64(end) <= limit) { knownEscape = true; escapeLimit = limit; }
           }`)
                .replace("bs.offset += 2;", `bs.offset += 2;
          if (escapeLimit && ptr <= end && end - ptr >= 4 && load<u16>(ptr) == 92)
            ptr = ${prefix}AppendRun(ptr, end, escapeLimit);`);
        }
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
            const injected = helpers + (batchOwned ? appendRun : "");
            const source = new Source(0, owner.normalizedPath, injected + decodeOwned + decodeEscape + discardRuns);
            const tokenizer = new Tokenizer(source);
            const functions = [];
            const helperCount = batchOwned ? 5 : 4;
            for (let i = 0; i < helperCount + 3; ++i) {
                const fn = parser.parseTopLevelStatement(tokenizer);
                if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement))
                    return false;
                functions.push(fn);
            }
            const originals = [owned, escape, skip];
            for (const [i, original] of originals.entries()) {
                if (functions[i + helperCount].name.text !== original.name.text)
                    return false;
            }
            for (const [i, original] of originals.entries())
                original.body = functions[i + helperCount].body;
            owner.statements.push(...functions.slice(0, helperCount));
            return true;
        }
        finally {
            parser.currentSource = previous;
        }
    }
    return false;
}
