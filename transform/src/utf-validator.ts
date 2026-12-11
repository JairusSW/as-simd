import { createHash } from "node:crypto";
import {
  ASTBuilder, BlockStatement, FunctionDeclaration, ImportStatement, Parser,
  Source, SourceKind, Tokenizer, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";

// Both units contribute to the exact validator being lowered. Resolve the
// actual sibling import so a different implementation cannot supply its helpers.
const validatorDigest = "b4ab27771f67a31ef48d195facf2a9f2a6aefebea6469fca94c86049269a306d";
const commonDigest = "4b43dfe185473d1cfb37ebd8952739e41abbfc22bc39eac5da3947875e6d7166";
const digest = (source: Source) => createHash("sha256").update(ASTBuilder.build(source)).digest("hex");

function asciiPrefix(): string {
  let terms = Array.from({ length: 16 }, (_, i) => `load<u64>(ptr, ${8 * i})`);
  while (terms.length > 1) {
    const pairs = [];
    for (let i = 0; i < terms.length; i += 2) pairs.push(`(${terms[i]} | ${terms[i + 1]})`);
    terms = pairs;
  }
  return `
  while (len - pos >= 128) {
    const ptr = buf + <usize>pos;
    if (${terms[0]} & top) break;
    pos += 128;
  }
`;
}

export type UtfWordSchedule = "grouped" | "sparse" | "wide";

const words = (mode: UtfWordSchedule) => `
@inline function __asSimdUtfWordEq(a: u64, b: u64): u64 {
  const low: u64 = 0x7f7f7f7f7f7f7f7f;
  const delta = a ^ b;
  return ~(((delta & low) + low) | delta) & 0x8080808080808080;
}

@inline function __asSimdUtfWordError(current: u64, preceding: u64): u64 {
  const top: u64 = 0x8080808080808080;
  ${mode !== "grouped" ? "if (((current | preceding) & top) == 0) return 0;" : ""}
  // Carry the previous three bytes into each lookback lane.
  const p1 = (preceding >> 56) | (current << 8);
  const p2 = (preceding >> 48) | (current << 16);
  const p3 = (preceding >> 40) | (current << 24);
  // A continuation is required after a lead, at distance two after a
  // three-byte lead, and at distance three after a four-byte lead.
  const lead = p1 & (p1 << 1);
  const lead3 = p2 & (p2 << 1) & (p2 << 2);
  const lead4 = p3 & (p3 << 1) & (p3 << 2) & (p3 << 3);
  const continuation = current & ~(current << 1);
  const misplaced = (continuation ^ (lead | lead3 | lead4)) & top;
  // Prohibit C0/C1 and F5–FF even if the following bytes fit their shape.
  const illegalShort = __asSimdUtfWordEq(current & 0xfefefefefefefefe, 0xc0c0c0c0c0c0c0c0);
  const illegalLong = ((current & 0x7f7f7f7f7f7f7f7f) + 0x0b0b0b0b0b0b0b0b) & current & top;
  // E0, ED, F0 and F4 constrain the next continuation's high nibble.
  const bit5 = current << 2;
  const bits45 = bit5 | (current << 3);
  const special = (__asSimdUtfWordEq(p1, 0xe0e0e0e0e0e0e0e0) & ~bit5)
    | (__asSimdUtfWordEq(p1, 0xedededededededed) & bit5)
    | (__asSimdUtfWordEq(p1, 0xf0f0f0f0f0f0f0f0) & ~bits45)
    | (__asSimdUtfWordEq(p1, 0xf4f4f4f4f4f4f4f4) & bits45);
  return misplaced | illegalShort | illegalLong | special;
}

function __asSimdUtfWords(buf: usize, len: i32): bool {
  const top: u64 = 0x8080808080808080;
  let pos = 0;
  let previous: u64 = 0;
  let bad: u64 = 0;
  ${mode === "wide" ? asciiPrefix() : ""}
  while (len - pos >= 64) {
    const ptr = buf + <usize>pos;
    const a = load<u64>(ptr);
    const b = load<u64>(ptr, 8);
    const c = load<u64>(ptr, 16);
    const d = load<u64>(ptr, 24);
    const e = load<u64>(ptr, 32);
    const f = load<u64>(ptr, 40);
    const g = load<u64>(ptr, 48);
    const h = load<u64>(ptr, 56);
    if (((a | b | c | d | e | f | g | h) & top) == 0) {
      if (previous & 0x8080800000000000) bad |= __asSimdUtfWordError(0, previous);
    } else {
      const first = (__asSimdUtfWordError(a, previous) | __asSimdUtfWordError(b, a)) | (__asSimdUtfWordError(c, b) | __asSimdUtfWordError(d, c));
      const second = (__asSimdUtfWordError(e, d) | __asSimdUtfWordError(f, e)) | (__asSimdUtfWordError(g, f) | __asSimdUtfWordError(h, g));
      bad |= first | second;
    }
    previous = h;
    pos += 64;
  }
  return bad != 0;
}

function __asSimdUtfDispatchWords(): void {
  // Preserve the original out-of-bounds behavior and keep the signed bound
  // of its loop representable after adjusting the cursor.
  if (len >= 64 && len <= 0x7fffffbf &&
      <u64>buf + <u32>len <= (<u64>memory.size() << 16)) {
    pos = len & ~63;
    const failed = __asSimdUtfWords(buf, pos);
    prevInput = v128.load(buf + <usize>pos - 16);
    prevIncomplete = is_incomplete(prevInput);
    error = v128.splat<u8>(failed ? 1 : 0);
  }
}
`;

/** Lower full 64-byte blocks using adjacent 64-bit words. Retain the
 * validator's original tail, including its writes to exported scratch. */
export function lowerUtfValidatorWords(parser: Parser, mode: UtfWordSchedule): number {
  const sources = new Map(parser.sources.map(source => [source.internalPath, source]));
  let rewrites = 0;
  for (const owner of parser.sources) {
    if (!owner.internalPath.endsWith("/utf/validate") || digest(owner) !== validatorDigest) continue;
    const imported = owner.statements.find(stmt =>
      stmt instanceof ImportStatement && stmt.path.value === "./common");
    const common = imported instanceof ImportStatement && sources.get(imported.internalPath);
    if (!common || digest(common) !== commonDigest) continue;
    const fn = owner.statements.find(stmt =>
      stmt instanceof FunctionDeclaration && stmt.name.text === "validateSimd");
    if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement) ||
        !(fn.body.statements[4] instanceof WhileStatement)) continue;
    const synthetic = new Source(SourceKind.User, owner.normalizedPath, words(mode));
    const tokenizer = new Tokenizer(synthetic);
    const saved = parser.currentSource;
    const declarations: FunctionDeclaration[] = [];
    parser.currentSource = owner;
    try {
      for (let i = 0; i < 4; i++) {
        const declaration = parser.parseTopLevelStatement(tokenizer);
        if (!(declaration instanceof FunctionDeclaration)) break;
        declarations.push(declaration);
      }
    } finally {
      parser.currentSource = saved;
    }
    const entry = declarations[3]?.body;
    if (!(entry instanceof BlockStatement)) continue;
    owner.statements.push(...declarations.slice(0, 3));
    fn.body.statements.splice(4, 0, ...entry.statements);
    rewrites++;
  }
  return rewrites;
}
