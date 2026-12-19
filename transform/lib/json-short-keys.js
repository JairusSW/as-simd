import { createHash } from "node:crypto";
import { BlockStatement, FunctionDeclaration, Source, Tokenizer, } from "assemblyscript/dist/assemblyscript.js";
import { buildProofText } from "./source-tree.js";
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
export function scheduleJsonShortKeys(parser) {
    for (const owner of parser.sources) {
        if (!owner.normalizedPath.endsWith("/assembly/deserialize/cursor.ts"))
            continue;
        const functions = new Map(owner.statements
            .filter((stmt) => stmt instanceof FunctionDeclaration)
            .map(stmt => [stmt.name.text, stmt]));
        if (![...signatures].every(([name, signature]) => {
            const fn = functions.get(name);
            const text = fn && buildProofText(fn);
            return text !== undefined && createHash("sha256").update(text).digest("hex") === signature;
        }))
            continue;
        const target = functions.get("skipCursorPlainKeyAndColon");
        if (!(target.body instanceof BlockStatement))
            return false;
        const previous = parser.currentSource;
        parser.currentSource = owner;
        try {
            const source = new Source(0, owner.normalizedPath, probe);
            const fragment = parser.parseTopLevelStatement(new Tokenizer(source));
            if (!(fragment instanceof FunctionDeclaration) || !(fragment.body instanceof BlockStatement))
                return false;
            target.body.statements.unshift(...fragment.body.statements);
            return true;
        }
        finally {
            parser.currentSource = previous;
        }
    }
    return false;
}
