import { createHash } from "node:crypto";
import { BlockStatement, FunctionDeclaration, Source, Tokenizer, } from "assemblyscript/dist/assemblyscript.js";
import { buildProofText } from "./source-tree.js";
const signatures = new Set([
    "70bfed647e07c3bcc861c02e768bec4a2d9b1db624ae11f4ac5ecc5a26954ea7",
    "7ca4cae4418ad85bddd8d4578401dae472e9a54b367383d28b7169776eab91b0",
]);
const close = /ptr \+= 2;\s+depth--;\s+if \(simd && !depth\) return ptr;\s*;\s+container = load<u8>\(DISCARD_CONTAINERS \+ usize\(depth\)\);\s+continue;/;
const run = `
          ptr += 2;
          depth--;
          if (simd && !depth) return ptr;
          container = load<u8>(DISCARD_CONTAINERS + usize(depth));
          if (JSON_MODE == JSONMode.SIMD && sizeof<Run>() == 4 && !isBoolean<Hybrid>()) {
            // In this specialization, repeated closing tokens have no
            // comma shortcut. The original loop handles the first other unit.
            while ((container & 0xffdf) == 91 && ptr < end && load<u16>(ptr) == container + 2) {
              ptr += 2;
              if (--depth == 0) return ptr;
              container = load<u8>(DISCARD_CONTAINERS + usize(depth));
            }
          }
          continue;
`;
const word = `
          if (JSON_MODE == JSONMode.SIMD && sizeof<Run>() == 4 && !isBoolean<Hybrid>() &&
              depth >= 4 && end - ptr >= 8 && __asSimdCloseSpanSafe) {
            // The three innermost parent kinds are adjacent bytes in
            // reverse order. Widen before adding the closing-token bias.
            let parents = u64(bswap<u32>(load<u32>(DISCARD_CONTAINERS + usize(depth - 4))) & 0x00ffffff);
            parents = (parents | (parents << 16)) & 0x000000ff0000ffff;
            parents = (parents | (parents << 8)) & 0x000000ff00ff00ff;
            const closes = ((parents << 16) + 0x0002000200020000) | u64(code);
            if ((parents & 0x000000df00df00df) == 0x0000005b005b005b && load<u64>(ptr) == closes) {
              ptr += 8;
              depth -= 4;
              if (!depth) return ptr;
              container = load<u8>(DISCARD_CONTAINERS + usize(depth));
              continue;
            }
          }
`;
export function scheduleJsonCloseRuns(parser, packed) {
    for (const owner of parser.sources) {
        if (!owner.normalizedPath.endsWith("/assembly/deserialize/cursor.ts"))
            continue;
        const walker = owner.statements.find(stmt => stmt instanceof FunctionDeclaration && stmt.name.text === "skipCheckedValue");
        if (!(walker instanceof FunctionDeclaration) || !(walker.body instanceof BlockStatement))
            continue;
        const text = buildProofText(walker);
        if (text === undefined || !signatures.has(createHash("sha256").update(text).digest("hex")) || !close.test(text))
            continue;
        const replacement = text.replace(close, packed ? word + run : run);
        const source = new Source(0, owner.normalizedPath, packed
            ? replacement.replace("  let depth = 0;", "  const __asSimdCloseSpanSafe = u64(end) <= (u64(memory.size()) << 16);\n  let depth = 0;")
            : replacement);
        const previous = parser.currentSource;
        parser.currentSource = owner;
        try {
            const fragment = parser.parseTopLevelStatement(new Tokenizer(source));
            if (!(fragment instanceof FunctionDeclaration) || !(fragment.body instanceof BlockStatement))
                return false;
            walker.body.statements = fragment.body.statements;
            return true;
        }
        finally {
            parser.currentSource = previous;
        }
    }
    return false;
}
