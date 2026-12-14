import { createHash } from "node:crypto";
import { ASTBuilder, BlockStatement, FunctionDeclaration, Source, Tokenizer, } from "assemblyscript/dist/assemblyscript.js";
const signatures = new Map([
    ["plainKeyEnd", "69eba9311546e4a135fc680a945950f312c51e56a475970e783e75ffcea11317"],
    ["skipCursorPlainKeyAndColon", "dfc22edfa7e50d3db6141a42648438f7d70d75d2f682408ad9c137a53d73c390"],
    ["isCursorKeyEvent", "e4d0594c1921b662f3c8e495bcf7ac642cbbe571bfad79aad839129619625c23"],
]);
const probe = `
function __asSimdShortJsonKey(): void {
  // The existing scalar prefix uses the event table when at least
  // 64 bytes remain from the payload. Stay within its first load's page
  // so an early event cannot turn into a trap on the extra lookahead.
  if (JSON_MODE == JSONMode.SIMD && JSON_STRICT &&
      start <= end && end - start >= 66 && (start & 65535) <= 65526) {
    const payload = start + 2;
    const word = load<u64>(payload);
    if (<u32>(word >> 16) == 0x003a0022) {
      if (!isCursorKeyEvent<Table>(<u16>word) && isCursorKeyEvent<Table>(34))
        return payload + 6;
    } else if (<u32>(word >> 32) == 0x003a0022) {
      if (!isCursorKeyEvent<Table>(<u16>word) &&
          !isCursorKeyEvent<Table>(<u16>(word >> 16)) && isCursorKeyEvent<Table>(34))
        return payload + 8;
    }
  }
}
`;
const grouped = `
function __asSimdGroupedJsonKey(): usize {
  if (JSON_MODE != JSONMode.NAIVE && ptr + 64 <= end) {
    let units = 32;
    // A word may read past the first event. Keeping all 64 source bytes
    // on the initial load's page preserves the scalar path's trap order.
    if (JSON_MODE == JSONMode.SIMD && JSON_STRICT && (ptr & 65535) <= 65472) {
      if (isCursorKeyEvent<Table>(load<u16>(ptr))) return ptr;
      if (isCursorKeyEvent<Table>(load<u16>(ptr, 2))) return ptr + 2;
      units -= 2;
      ptr += 4;
      for (; units >= 4; units -= 4) {
        const word = load<u64>(ptr);
        const events = <u32>isCursorKeyEvent<Table>(<u16>word) |
          (<u32>isCursorKeyEvent<Table>(<u16>(word >> 16)) << 1) |
          (<u32>isCursorKeyEvent<Table>(<u16>(word >> 32)) << 2) |
          (<u32>isCursorKeyEvent<Table>(<u16>(word >> 48)) << 3);
        if (events) return ptr + (<usize>ctz(events) << 1);
        ptr += 8;
      }
    }
    while (units-- > 0) {
      if (isCursorKeyEvent<Table>(load<u16>(ptr))) return ptr;
      ptr += 2;
    }
  }
  return plainStringEnd(ptr, end);
}
`;
export function scheduleJsonShortKeys(parser, mode = "short") {
    for (const owner of parser.sources) {
        if (!owner.normalizedPath.endsWith("/assembly/deserialize/cursor.ts"))
            continue;
        const functions = new Map(owner.statements
            .filter((stmt) => stmt instanceof FunctionDeclaration)
            .map(stmt => [stmt.name.text, stmt]));
        if (![...signatures].every(([name, signature]) => {
            const fn = functions.get(name);
            return fn && createHash("sha256").update(ASTBuilder.build(fn)).digest("hex") === signature;
        }))
            continue;
        const target = functions.get(mode === "words" ? "plainKeyEnd" : "skipCursorPlainKeyAndColon");
        if (!(target.body instanceof BlockStatement))
            return false;
        const previous = parser.currentSource;
        parser.currentSource = owner;
        try {
            const source = new Source(0, owner.normalizedPath, mode === "words" ? grouped : probe);
            const fragment = parser.parseTopLevelStatement(new Tokenizer(source));
            if (!(fragment instanceof FunctionDeclaration) || !(fragment.body instanceof BlockStatement))
                return false;
            if (mode === "words")
                target.body = fragment.body;
            else
                target.body.statements.unshift(...fragment.body.statements);
            return true;
        }
        finally {
            parser.currentSource = previous;
        }
    }
    return false;
}
