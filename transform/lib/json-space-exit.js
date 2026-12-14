import { createHash } from "node:crypto";
import { ASTBuilder, BlockStatement, FunctionDeclaration, IfStatement, Source, Tokenizer, } from "assemblyscript/dist/assemblyscript.js";
const signature = "cf341bc00da558367e931e2d0b52725204a348a96cff7f8dd26a7c9e37fcba5e";
export function scheduleJsonSpaceExit(parser, mode) {
    for (const owner of parser.sources) {
        if (!owner.normalizedPath.endsWith("/assembly/deserialize/cursor.ts"))
            continue;
        const spaces = owner.statements.find(stmt => stmt instanceof FunctionDeclaration && stmt.name.text === "skipCursorSpaces");
        if (!(spaces instanceof FunctionDeclaration) || !(spaces.body instanceof BlockStatement) ||
            createHash("sha256").update(ASTBuilder.build(spaces)).digest("hex") !== signature)
            continue;
        const [wide, afterNewline] = spaces.body.statements;
        if (!(wide instanceof IfStatement) || !(wide.ifTrue instanceof BlockStatement) ||
            !(afterNewline instanceof IfStatement) || !(afterNewline.ifTrue instanceof BlockStatement))
            return false;
        const locate = mode === "mask" ? `
        return ptr + usize(ctz(~i8x16.bitmask(i16x8.eq(difference, i16x8.splat(0)))));
    ` : `
        const low = u64(i64x2.extract_lane(difference, 0));
        if (low != 0) return ptr + usize((ctz(low) >> 4) << 1);
        const high = u64(i64x2.extract_lane(difference, 1));
        return ptr + 8 + usize((ctz(high) >> 4) << 1);
    `;
        const source = new Source(0, owner.normalizedPath, `
function __asSimdFindIndentationEnd(): void {
  while (ptr + 16 <= end) {
    const difference = v128.xor(v128.load(ptr), i16x8.splat(32));
    if (v128.any_true(difference)) {
      ${locate}
    }
    ptr += 16;
  }
  if (ptr + 8 <= end) {
    const difference = load<u64>(ptr) ^ 0x0020002000200020;
    if (difference != 0) return ptr + usize((ctz(difference) >> 4) << 1);
    ptr += 8;
  }
}
`);
        const previous = parser.currentSource;
        parser.currentSource = owner;
        try {
            const fragment = parser.parseTopLevelStatement(new Tokenizer(source));
            if (!(fragment instanceof FunctionDeclaration) || !(fragment.body instanceof BlockStatement))
                return false;
            const [vectorLoop, wordProbe] = fragment.body.statements;
            wide.ifTrue.statements = [vectorLoop];
            afterNewline.ifTrue.statements = [wordProbe];
            return true;
        }
        finally {
            parser.currentSource = previous;
        }
    }
    return false;
}
