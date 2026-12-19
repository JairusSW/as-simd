import { createHash } from "node:crypto";
import { BlockStatement, FunctionDeclaration, IfStatement, Source, Tokenizer, WhileStatement, } from "assemblyscript/dist/assemblyscript.js";
import { buildProofText } from "./source-tree.js";
const signature = "dbe911719b2d98c5d203a37f3fe1b86975f6d3bc49de194bae2c875c91882d1e";
const flagName = "__asSimdStringEventFlags";
const wordFlags = `
@inline function ${flagName}(word: u64): u64 {
  const top: u64 = 0x8000800080008000;
  const ones: u64 = 0x0001000100010001;
  const quote = word ^ 0x0022002200220022;
  const slash = word ^ 0x005c005c005c005c;
  const controls = ~(((word | top) - 0x0020002000200020) | word);
  return (((quote - ones) & ~quote) | ((slash - ones) & ~slash) | controls) & top;
}
`;
function eventTile(mixed) {
    const vectorType = mixed ? "i16x8" : "i8x16";
    const input = mixed ? "tail" : "i8x16.narrow_i16x8_s(tail, last)";
    return `
function __asSimdEventTile(): void {
  if (ptr <= end && end - ptr >= 128 && u64(end) <= (u64(memory.size()) << 16)) {
    while (end - ptr >= 64) {
      const head = v128.load(ptr);
      ${mixed ? "const lo = load<u64>(ptr, 48);" : ""}
      const middle = v128.load(ptr, 16);
      ${mixed ? "const hi = load<u64>(ptr, 56);" : ""}
      const tail = v128.load(ptr, 32);
      ${mixed ? "" : "const last = v128.load(ptr, 48);"}
      const first = i8x16.narrow_i16x8_s(head, middle);
      const second = ${input};
      const earlier = v128.or(
        v128.or(i8x16.eq(first, i8x16.splat(34)), i8x16.eq(first, i8x16.splat(92))),
        i8x16.lt_u(first, i8x16.splat(32)),
      );
      const later = v128.or(
        v128.or(${vectorType}.eq(second, ${vectorType}.splat(34)), ${vectorType}.eq(second, ${vectorType}.splat(92))),
        ${vectorType}.lt_u(second, ${vectorType}.splat(32)),
      );
      ${mixed ? `const loEvents = ${flagName}(lo), hiEvents = ${flagName}(hi);` : ""}
      if (v128.any_true(v128.or(earlier, later))${mixed ? " || (loEvents | hiEvents) != 0" : ""}) {
        const mask = i8x16.bitmask(earlier);
        if (mask) return ptr + usize(ctz(mask) << 1);
        const laterMask = ${vectorType}.bitmask(later);
        ${mixed ? `if (laterMask) return ptr + 32 + usize(ctz(laterMask) << 1);
        if (loEvents) return ptr + 48 + usize((ctz(loEvents) >> 4) << 1);
        return ptr + 56 + usize((ctz(hiEvents) >> 4) << 1);` :
        "return ptr + 32 + usize(ctz(laterMask) << 1);"}
      }
      ptr += 64;
    }
  }
}
`;
}
export function scheduleJsonStringEvents(parser, mode) {
    for (const owner of parser.sources) {
        if (!owner.normalizedPath.endsWith("/assembly/deserialize/cursor.ts"))
            continue;
        const scan = owner.statements.find(stmt => stmt instanceof FunctionDeclaration && stmt.name.text === "plainStringEnd");
        if (!(scan instanceof FunctionDeclaration) || !(scan.body instanceof BlockStatement))
            continue;
        const text = buildProofText(scan);
        if (text === undefined || createHash("sha256").update(text).digest("hex") !== signature)
            continue;
        if (owner.text.includes(flagName))
            return false;
        const vector = scan.body.statements[1];
        if (!(vector instanceof IfStatement) || !(vector.ifTrue instanceof BlockStatement))
            return false;
        const [entry, long, tail] = vector.ifTrue.statements;
        if (!(entry instanceof IfStatement) || !(long instanceof WhileStatement) || !(tail instanceof WhileStatement))
            return false;
        if (mode === "owned-mask" || mode === "owned-nibbles") {
            if (!(long.body instanceof BlockStatement))
                return false;
            const statements = long.body.statements;
            const original = statements.at(-2);
            if (!(original instanceof IfStatement))
                return false;
            const pack = mode === "owned-nibbles" ? `
        // Moving the high byte down by four bits puts both flags in the
        // low byte of each halfword. Gather those eight bytes into one word.
        const pairs = i16x8.shr_u(special, 4);
        const flags = i8x16.shuffle(pairs, pairs, 0, 2, 4, 6, 8, 10, 12, 14, 0, 2, 4, 6, 8, 10, 12, 14);
        const mask = i64x2.extract_lane(flags, 0);
        if (mask) return ptr + usize(ctz(mask) >> 1);
      ` : `
        const mask = i8x16.bitmask(special);
        if (mask) return ptr + usize(ctz(mask) << 1);
      `;
            const source = new Source(0, owner.normalizedPath, `
        function __asSimdOwnedEvents(): void { if (isBoolean<ExactLong>()) { ${pack} } }
      `);
            const previous = parser.currentSource;
            parser.currentSource = owner;
            try {
                const fragment = parser.parseTopLevelStatement(new Tokenizer(source));
                if (!(fragment instanceof FunctionDeclaration) || !(fragment.body instanceof BlockStatement))
                    return false;
                const owned = fragment.body.statements[0];
                if (!(owned instanceof IfStatement))
                    return false;
                owned.ifFalse = original;
                statements[statements.length - 2] = owned;
                return true;
            }
            finally {
                parser.currentSource = previous;
            }
        }
        if (mode === "tiles" || mode === "tiles-gp") {
            const mixed = mode === "tiles-gp";
            const source = new Source(0, owner.normalizedPath, (mixed ? wordFlags : "") + eventTile(mixed));
            const previous = parser.currentSource;
            parser.currentSource = owner;
            try {
                const tokenizer = new Tokenizer(source);
                const flags = mixed ? parser.parseTopLevelStatement(tokenizer) : undefined;
                const fragment = parser.parseTopLevelStatement(tokenizer);
                if (mixed && !(flags instanceof FunctionDeclaration) ||
                    !(fragment instanceof FunctionDeclaration) || !(fragment.body instanceof BlockStatement))
                    return false;
                vector.ifTrue.statements.splice(1, 0, fragment.body.statements[0]);
                if (flags)
                    owner.statements.push(flags);
                return true;
            }
            finally {
                parser.currentSource = previous;
            }
        }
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
            const source = new Source(0, owner.normalizedPath, `
function __asSimdExactLongEvents(): void {
  ${exactLoop}
}
`);
            const previous = parser.currentSource;
            parser.currentSource = owner;
            try {
                const fragment = parser.parseTopLevelStatement(new Tokenizer(source));
                if (!(fragment instanceof FunctionDeclaration) || !(fragment.body instanceof BlockStatement))
                    return false;
                const guarded = fragment.body.statements[0];
                if (!(guarded instanceof IfStatement))
                    return false;
                if (mode === "exact") {
                    guarded.ifFalse = long;
                    vector.ifTrue.statements[1] = guarded;
                }
                else {
                    if (!(tail.body instanceof BlockStatement))
                        return false;
                    tail.body.statements.push(guarded);
                }
                return true;
            }
            finally {
                parser.currentSource = previous;
            }
        }
        if (mode === "long" || mode === "long-gp") {
            const source = new Source(0, owner.normalizedPath, `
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
                if (!(fragment instanceof FunctionDeclaration) || !(fragment.body instanceof BlockStatement))
                    return false;
                vector.ifTrue.statements[1] = fragment.body.statements[0];
                return true;
            }
            finally {
                parser.currentSource = previous;
            }
        }
        const source = new Source(0, owner.normalizedPath, wordFlags + `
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
                !(fragment.body instanceof BlockStatement))
                return false;
            if (mode !== "tail")
                vector.ifTrue.statements[0] = fragment.body.statements[0];
            if (mode !== "pair") {
                vector.ifTrue.statements[2] = fragment.body.statements[1];
                owner.statements.push(flags);
            }
            return true;
        }
        finally {
            parser.currentSource = previous;
        }
    }
    return false;
}
