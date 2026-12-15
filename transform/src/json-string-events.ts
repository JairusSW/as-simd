import { createHash } from "node:crypto";
import {
  ASTBuilder, BlockStatement, FunctionDeclaration, IfStatement, Parser, Source, SourceKind, Tokenizer, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";

const signature = "dbe911719b2d98c5d203a37f3fe1b86975f6d3bc49de194bae2c875c91882d1e";
const flagName = "__asSimdStringEventFlags";
export type JsonStringEvents = "pair" | "tail" | "both" | "long" | "long-gp" | "exact" | "resume";

/** Compact the discard entry independently from the ordered UTF-16 tail. */
export function scheduleJsonStringEvents(parser: Parser, mode: JsonStringEvents): boolean {
  for (const owner of parser.sources) {
    if (!owner.normalizedPath.endsWith("/assembly/deserialize/cursor.ts")) continue;
    const scan = owner.statements.find(stmt => stmt instanceof FunctionDeclaration && stmt.name.text === "plainStringEnd");
    if (!(scan instanceof FunctionDeclaration) || !(scan.body instanceof BlockStatement) ||
        createHash("sha256").update(ASTBuilder.build(scan)).digest("hex") !== signature) continue;
    if (owner.text.includes(flagName)) return false;
    const vector = scan.body.statements[1];
    if (!(vector instanceof IfStatement) || !(vector.ifTrue instanceof BlockStatement)) return false;
    const [entry, long, tail] = vector.ifTrue.statements;
    if (!(entry instanceof IfStatement) || !(long instanceof WhileStatement) || !(tail instanceof WhileStatement)) return false;

    if (mode === "exact" || mode === "resume") {
      const exactLoop = `
  if (!isBoolean<ExactLong>() && ptr <= end && end - ptr >= ${mode === "resume" ? 64 : 32} &&
      u64(end) <= (u64(memory.size()) << 16)) {
    while (end - ptr >= 32) {
      const input = i8x16.narrow_i16x8_s(v128.load(ptr), v128.load(ptr, 16));
      const special = v128.or(
        v128.or(i8x16.eq(input, i8x16.splat(34)), i8x16.eq(input, i8x16.splat(92))),
        i8x16.lt_u(input, i8x16.splat(32)),
      );
      if (v128.any_true(special)) return ptr + usize(ctz(i8x16.bitmask(special)) << 1);
      ptr += 32;
    }
  }
`;
      const source = new Source(SourceKind.User, owner.normalizedPath, `
function __asSimdExactLongEvents(): void {
  ${exactLoop}
}
`);
      const previous = parser.currentSource;
      parser.currentSource = owner;
      try {
        const fragment = parser.parseTopLevelStatement(new Tokenizer(source));
        if (!(fragment instanceof FunctionDeclaration) || !(fragment.body instanceof BlockStatement)) return false;
        const guarded = fragment.body.statements[0];
        if (!(guarded instanceof IfStatement)) return false;
        if (mode === "exact") {
          // An overstated span retains the original conservative exit.
          guarded.ifFalse = long;
          vector.ifTrue.statements[1] = guarded;
        } else {
          if (!(tail.body instanceof BlockStatement)) return false;
          // Stay on the original path through the first ordered 16-byte
          // check. A true event returns before it can trigger the resume.
          tail.body.statements.push(guarded);
        }
        return true;
      } finally {
        parser.currentSource = previous;
      }
    }

    if (mode === "long" || mode === "long-gp") {
      const source = new Source(SourceKind.User, owner.normalizedPath, `
function __asSimdJsonLongEvents(): void {
  while (ptr + 32 <= end) {
    const bytes = i8x16.narrow_i16x8_s(v128.load(ptr), v128.load(ptr + 16));
    const controls = isBoolean<ExactLong>()
      ? i8x16.lt_u(bytes, i8x16.splat(32))
      : i8x16.lt_s(bytes, i8x16.splat(32));
    const special = v128.or(v128.or(i8x16.eq(bytes, i8x16.splat(34)), i8x16.eq(bytes, i8x16.splat(92))), controls);
    if (v128.any_true(special)) {
      if (isBoolean<ExactLong>()) return ptr + usize(ctz(i8x16.bitmask(special)) << 1);
      if (ptr + 32 < ptr) break;
      // Negative narrowed bytes are conservative candidates, never actual
      // events. Both original vectors have already been loaded.
      const exact = v128.andnot(special, i8x16.lt_s(bytes, i8x16.splat(0)));
      ${mode === "long-gp" ? `
      const lo = i64x2.extract_lane(exact, 0);
      if (lo) return ptr + usize(ctz(lo) >> 2);
      const hi = i64x2.extract_lane(exact, 1);
      if (hi) return ptr + 16 + usize(ctz(hi) >> 2);` : `
      const mask = i8x16.bitmask(exact);
      if (mask) return ptr + usize(ctz(mask) << 1);`}
      // An overstated end needs the original 16-byte tail: it can find an
      // event before the second load of a later 32-byte window would trap.
      if (<u64>end > (<u64>memory.size() << 16)) break;
    }
    ptr += 32;
  }
}
`);
      const previous = parser.currentSource;
      parser.currentSource = owner;
      try {
        const fragment = parser.parseTopLevelStatement(new Tokenizer(source));
        if (!(fragment instanceof FunctionDeclaration) || !(fragment.body instanceof BlockStatement)) return false;
        vector.ifTrue.statements[1] = fragment.body.statements[0];
        return true;
      } finally {
        parser.currentSource = previous;
      }
    }

    const source = new Source(SourceKind.User, owner.normalizedPath, `
@inline function ${flagName}(word: u64): u64 {
  const top: u64 = 0x8000800080008000;
  const ones: u64 = 0x0001000100010001;
  const quote = word ^ 0x0022002200220022;
  const slash = word ^ 0x005c005c005c005c;
  const controls = ~(((word | top) - 0x0020002000200020) | word);
  return (((quote - ones) & ~quote) | ((slash - ones) & ~slash) | controls) & top;
}
function __asSimdJsonEventScan(): void {
  if (!isBoolean<ExactLong>() && ptr + 32 <= end) {
    // Signed narrowing preserves ASCII and maps every other code unit
    // outside the byte event set, including negative signed halfwords.
    const bytes = i8x16.narrow_i16x8_s(v128.load(ptr), v128.load(ptr + 16));
    const special = v128.or(
      v128.or(i8x16.eq(bytes, i8x16.splat(34)), i8x16.eq(bytes, i8x16.splat(92))),
      i8x16.lt_u(bytes, i8x16.splat(32)),
    );
    if (v128.any_true(special)) return ptr + usize(ctz(i8x16.bitmask(special)) << 1);
    ptr += 32;
  }
  while (ptr + 16 <= end) {
    // Read both halves before inspecting either. The original v128 load
    // must trap when its upper half is inaccessible, even on a low match.
    const left = load<u64>(ptr);
    const right = load<u64>(ptr, 8);
    const lo = ${flagName}(left);
    if (lo) return ptr + usize((ctz(lo) >> 4) << 1);
    const hi = ${flagName}(right);
    if (hi) return ptr + 8 + usize((ctz(hi) >> 4) << 1);
    ptr += 16;
  }
}
`);
    const previous = parser.currentSource;
    parser.currentSource = owner;
    try {
      const tokenizer = new Tokenizer(source);
      const flags = parser.parseTopLevelStatement(tokenizer);
      const fragment = parser.parseTopLevelStatement(tokenizer);
      if (!(flags instanceof FunctionDeclaration) || !(fragment instanceof FunctionDeclaration) ||
          !(fragment.body instanceof BlockStatement)) return false;
      if (mode !== "tail") vector.ifTrue.statements[0] = fragment.body.statements[0];
      if (mode !== "pair") {
        // A borrow can mark a lane after an exact quote or slash. Only
        // the first marked lane is used, which cannot be a borrow artifact.
        vector.ifTrue.statements[2] = fragment.body.statements[1];
        owner.statements.push(flags);
      }
      return true;
    } finally {
      parser.currentSource = previous;
    }
  }
  return false;
}
