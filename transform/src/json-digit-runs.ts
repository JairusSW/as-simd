import { createHash } from "node:crypto";
import {
  ASTBuilder, BlockStatement, FunctionDeclaration, Parser, Source, SourceKind, Tokenizer,
  WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";

const signature = "87919a4d1fa6fca7357928e5994281e38e344655fe8c9e90bb02131d91bd8863";

/** Keep the short SWAR probe and consume the next eight digits together. */
export function scheduleJsonDigitRuns(parser: Parser, earlyMask: boolean): boolean {
  for (const owner of parser.sources) {
    if (!owner.normalizedPath.endsWith("/assembly/util/scanDigits.ts") ||
        createHash("sha256").update(ASTBuilder.build(owner)).digest("hex") !== signature) continue;
    const scan = owner.statements.find(node =>
      node instanceof FunctionDeclaration && node.name.text === "scanDigits");
    if (!(scan instanceof FunctionDeclaration) || !(scan.body instanceof BlockStatement)) return false;
    const wide = scan.body.statements.find(node => node instanceof WhileStatement);
    if (!(wide instanceof WhileStatement) || !(wide.body instanceof BlockStatement)) return false;
    const source = new Source(SourceKind.User, owner.normalizedPath, `
function __asSimdJsonDigits(): void {
  // A declared end beyond memory must keep the original four-lane fault
  // order. Probe only if the new vector is actually readable.
  if (remaining >= 16 && u64(ptr) + 16 <= (u64(memory.size()) << 16)) {
    const invalid = i16x8.gt_u(i16x8.sub(v128.load(ptr), i16x8.splat(48)), i16x8.splat(9));
    ${earlyMask ? `
    const mask = i16x8.bitmask(invalid);
    if (mask) return ptr + usize(ctz(mask) << 1);` : `
    if (v128.any_true(invalid)) return ptr + usize(ctz(i16x8.bitmask(invalid)) << 1);`}
    ptr += 16;
    remaining -= 16;
  }
}
`);
    const previous = parser.currentSource;
    parser.currentSource = owner;
    try {
      const parsed = parser.parseTopLevelStatement(new Tokenizer(source));
      if (!(parsed instanceof FunctionDeclaration) || !(parsed.body instanceof BlockStatement)) return false;
      wide.body.statements.push(...parsed.body.statements);
      return true;
    } finally {
      parser.currentSource = previous;
    }
  }
  return false;
}
