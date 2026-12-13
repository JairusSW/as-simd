import { createHash } from "node:crypto";
import {
  ASTBuilder, BlockStatement, FunctionDeclaration, Parser, Source, SourceKind, Tokenizer,
  WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";

const signature = "87919a4d1fa6fca7357928e5994281e38e344655fe8c9e90bb02131d91bd8863";

export type JsonDigitSchedule = "hybrid" | "hybrid-mask" | "stream" | "narrow-run" |
  "page" | "page-pair" | "page-once" | "page-pair-once";

function inPage(bytes: number): string {
  // The previously consumed byte proves this entire Wasm page is mapped.
  // Starting at its successor checks the next block without probing memory.size.
  return `remaining >= ${bytes} && ((ptr - 1) & 65535) < ${65536 - bytes}`;
}

function pageProbe(pairs: boolean, once: boolean): string {
  return `
    ${pairs ? `
    ${once ? "if" : "while"} (${inPage(32)}) {
      const ascii = i8x16.narrow_i16x8_u(v128.load(ptr), v128.load(ptr, 16));
      const invalid = i8x16.gt_u(i8x16.sub(ascii, i8x16.splat(48)), i8x16.splat(9));
      if (v128.any_true(invalid)) return ptr + usize(ctz(i8x16.bitmask(invalid)) << 1);
      ptr += 32;
      remaining -= 32;
    }` : ""}
    ${pairs && once ? "else " : ""}${pairs || once ? "if" : "while"} (${inPage(16)}) {
      const invalid = i16x8.gt_u(i16x8.sub(v128.load(ptr), i16x8.splat(48)), i16x8.splat(9));
      if (v128.any_true(invalid)) return ptr + usize(ctz(i16x8.bitmask(invalid)) << 1);
      ptr += 16;
      remaining -= 16;
    }
  `;
}

/** Keep the short SWAR probe before attempting a wider scan. */
export function scheduleJsonDigitRuns(parser: Parser, schedule: JsonDigitSchedule): boolean {
  const stream = schedule === "stream" || schedule === "narrow-run";
  const narrow = schedule === "narrow-run";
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
  ${schedule.startsWith("page") ? pageProbe(schedule.includes("pair"), schedule.endsWith("once")) : `
  // A declared end beyond memory must keep the original four-lane fault
  // order. Probe only if the new vector is actually readable.
  if (remaining >= 16 && u64(ptr) + 16 <= (u64(memory.size()) << 16)) {
    const invalid = i16x8.gt_u(i16x8.sub(v128.load(ptr), i16x8.splat(48)), i16x8.splat(9));
    ${schedule === "hybrid-mask" ? `
    const mask = i16x8.bitmask(invalid);
    if (mask) return ptr + usize(ctz(mask) << 1);` : `
    if (v128.any_true(invalid)) return ptr + usize(ctz(i16x8.bitmask(invalid)) << 1);`}
    ptr += 16;
    remaining -= 16;
    ${stream ? `
    // Check the remaining declared span once. The original loop still
    // handles truncated memory, preserving early returns and trap order.
    if (remaining >= ${narrow ? 32 : 16} && u64(ptr) + remaining <= (u64(memory.size()) << 16)) {
      while (remaining >= ${narrow ? 32 : 16}) {
        ${narrow ? `
        // Unsigned narrowing saturates every non-ASCII value outside
        // the digit range, including negative signed halfwords.
        const ascii = i8x16.narrow_i16x8_u(v128.load(ptr), v128.load(ptr, 16));
        const invalid = i8x16.gt_u(i8x16.sub(ascii, i8x16.splat(48)), i8x16.splat(9));
        if (v128.any_true(invalid)) return ptr + usize(ctz(i8x16.bitmask(invalid)) << 1);` : `
        const invalid = i16x8.gt_u(i16x8.sub(v128.load(ptr), i16x8.splat(48)), i16x8.splat(9));
        if (v128.any_true(invalid)) return ptr + usize(ctz(i16x8.bitmask(invalid)) << 1);`}
        ptr += ${narrow ? 32 : 16};
        remaining -= ${narrow ? 32 : 16};
      }
    }` : ""}
  }
`}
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
