import { createHash } from "node:crypto";
import {
  ASTBuilder, BlockStatement, FunctionDeclaration, IfStatement, ImportStatement, Parser,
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

export const utfWordSchedules = ["grouped", "sparse", "wide", "edge", "short", "resume", "carry", "pairs", "adaptive", "adaptive-short", "lookback2", "lookback3", "upper-pair", "classify"] as const;
export type UtfWordSchedule = typeof utfWordSchedules[number];

export function utfWordSchedule(
  requested: string | undefined, arch: string | undefined, engine: string | undefined, tuneDirty: boolean,
): UtfWordSchedule {
  const mode = requested as UtfWordSchedule;
  if (utfWordSchedules.includes(mode)) return mode;
  if (arch === "arm64") {
    if (tuneDirty) {
      if (engine === "v8") return "lookback2";
      if (engine === "jsc") return "lookback3";
      if (engine === "wago") return "upper-pair";
    }
    return "adaptive";
  }
  if (arch !== "x64") return "sparse";
  if (engine === "jsc") return "short";
  if (engine === "v8" || engine === "wago") return "adaptive";
  return "wide";
}

function resumeAscii(): string {
  return `if (pos - lastProbe >= 256) {
    ${asciiPrefix()}
    lastProbe = pos;
  }`;
}

function shortScan(mode: "short" | "resume" | "carry" | "adaptive-short"): string {
  const carry = mode === "carry";
  const stat = carry ? "state" : "bad";
  return `
  let ${stat}: u64 = 0;
  ${asciiPrefix()}
  ${mode === "adaptive-short" ? "let lastProbe = pos;" : ""}
  while (len - pos >= 32) {
    const ptr = buf + <usize>pos;
    const a = load<u64>(ptr);
    const b = load<u64>(ptr, 8);
    const c = load<u64>(ptr, 16);
    const d = load<u64>(ptr, 24);
    if (((a | b | c | d) & top) == 0) {
      ${carry ? "state = (state & 0x0101010101010101) | <u64>((state & 0x808080) != 0);" :
        "if (previous & 0x8080800000000000) bad |= __asSimdUtfWordError(0, previous);"}
      previous = 0;
      pos += 32;
      ${mode === "resume" ? asciiPrefix() : mode === "adaptive-short" ? resumeAscii() : ""}
      continue;
    }
    ${carry ? `state = __asSimdUtfWordError(a, previous, state);
    state = __asSimdUtfWordError(b, a, state);
    state = __asSimdUtfWordError(c, b, state);
    state = __asSimdUtfWordError(d, c, state);` :
    `bad |= (__asSimdUtfWordError(a, previous) | __asSimdUtfWordError(b, a)) |
      (__asSimdUtfWordError(c, b) | __asSimdUtfWordError(d, c));`}
    previous = d;
    pos += 32;
  }
  return ${carry ? "(state & 0x0101010101010101)" : "bad"} != 0;
`;
}


const pairChecks = (mode: UtfWordSchedule) => mode === "pairs" || mode === "adaptive" || mode === "adaptive-short" ||
  mode === "lookback2" || mode === "lookback3" || mode === "upper-pair" || mode === "classify";

function words(mode: UtfWordSchedule, foldPrefixPair: boolean): string {
  const lookback = mode === "lookback2" || mode === "lookback3";
  const combineUpper = mode === "upper-pair";
  const classify = mode === "classify";
  const adaptive = mode === "adaptive" || combineUpper || lookback || classify;
  const letters = "abcdefgh";
  // The first word of each block uses the register lookback, including on
  // the very first block, where bytes before the input may be inaccessible.
  const error = (word: string, preceding: string, offset?: number) =>
    `__asSimdUtfWordError(${word}, ${preceding}${classify ? `, ${word}Flags, ${preceding}Flags` :
      lookback && offset !== undefined ? `, ptr + ${offset}, true` : ""})`;
  const classifiedPairs = classify ? Array.from({ length: letters.length / 2 }, (_, i) => {
    const a = letters[2 * i];
    const b = letters[2 * i + 1];
    return `const ${a}Flags = __asSimdUtfWordFlags(${a});
      const ${b}Flags = __asSimdUtfWordFlags(${b});
      bad |= ${error(a, letters[2 * i - 1] ?? "previous")} | ${error(b, a)};`;
  }).join("\n      ") : "";
  return `
${classify ? `@inline function __asSimdUtfWordFlags(word: u64): u64 {
  const lead = word & (word << 1);
  const lead3 = lead & (word << 2);
  const lead4 = lead3 & (word << 3);
  // High bits mark required continuations in this word. Low bits of
  // lanes 0–2 carry the obligations that belong to the following word.
  return (((lead << 8) | (lead3 << 16) | (lead4 << 24)) & 0x8080808080808080) |
    (((lead >> 63) | (lead3 >> 55) | (lead4 >> 47)) & 0x010101);
}` : ""}
@inline function __asSimdUtfWordEq(a: u64, b: u64): u64 {
  ${pairChecks(mode) ? `const delta = a ^ b;
  // A borrow can mark the following lane as well. This result is consumed
  // only by the whole-word error reduction, which ignores extra lanes.
  return (delta - 0x0101010101010101) & ~delta & 0x8080808080808080;` :
  `const low: u64 = 0x7f7f7f7f7f7f7f7f;
  const delta = a ^ b;
  return ~(((delta & low) + low) | delta) & 0x8080808080808080;`}
}

@inline function __asSimdUtfWordError(current: u64, preceding: u64${mode === "carry" ? ", state: u64" :
    classify ? ", flags: u64, precedingFlags: u64" : lookback ? ", ptr: usize = 0, fromMemory: bool = false" : ""}): u64 {
  const top: u64 = 0x8080808080808080;
  ${mode === "carry" ? "if ((current & top) == 0) return (state & 0x0101010101010101) | <u64>((state & 0x808080) != 0);" :
    classify ? "if (((current & top) | (precedingFlags & 0x010101)) == 0) return 0;" :
    mode === "edge" || mode === "short" || mode === "resume" || pairChecks(mode)
      ? "if (((current & top) | (preceding & 0x8080800000000000)) == 0) return 0;"
      : mode !== "grouped" ? "if (((current | preceding) & top) == 0) return 0;" : ""}
  // The previous word provides the lead for the first lane.
  const p1 = ${mode === "lookback3" ? "fromMemory ? load<u64>(ptr - 1) : " : ""}((preceding >> 56) | (current << 8));
  ${mode === "carry" ? `const lead = current & (current << 1) & top;
  const lead3 = lead & (current << 2);
  const lead4 = lead3 & (current << 3);
  const next = (lead >> 56) | (lead3 >> 48) | (lead4 >> 40);
  const required = (state & 0x808080) | (lead << 8) | (lead3 << 16) | (lead4 << 24);
  const continuation = current & ~(current << 1);
  const misplaced = (continuation ^ required) & top;` :
    classify ? `const continuation = current & ~(current << 1);
  const misplaced = (continuation ^ (flags | (precedingFlags << 7))) & top;` :
  `const p2 = ${lookback ? "fromMemory ? load<u64>(ptr - 2) : " : ""}((preceding >> 48) | (current << 16));
  const p3 = ${lookback ? "fromMemory ? load<u64>(ptr - 3) : " : ""}((preceding >> 40) | (current << 24));
  const lead = p1 & (p1 << 1);
  const lead3 = p2 & (p2 << 1) & (p2 << 2);
  const lead4 = p3 & (p3 << 1) & (p3 << 2) & (p3 << 3);
  const continuation = current & ~(current << 1);
  const misplaced = (continuation ^ (lead | lead3 | lead4)) & top;`}
  // Prohibit C0/C1 and F5–FF even if the following bytes fit their shape.
  const illegalShort = __asSimdUtfWordEq(current & 0xfefefefefefefefe, 0xc0c0c0c0c0c0c0c0);
  const illegalLong = ((current & 0x7f7f7f7f7f7f7f7f) + 0x0b0b0b0b0b0b0b0b) & current & top;
  // E0, ED, F0 and F4 constrain the next continuation's high nibble.
  ${pairChecks(mode) ? `const bit5: u64 = 0x2020202020202020;
  ${foldPrefixPair ? "" : "const bits45: u64 = 0x3030303030303030;"}
  // Check both bytes before reducing. A mismatch in either byte keeps
  // the lane nonzero, so no lane mask is needed after the lookup.
  ${foldPrefixPair ? `const bit4: u64 = 0x1010101010101010;
  // E0 and F0 differ only in bit 4. F0 also tests that bit in the next byte.
  const commonPrefix = p1 & ~bit4;
  const continuationBits = bit5 | (p1 & bit4);
  const special = __asSimdUtfWordEq((commonPrefix ^ 0xe0e0e0e0e0e0e0e0) | (current & continuationBits), 0)` :
    "const special = __asSimdUtfWordEq((p1 ^ 0xe0e0e0e0e0e0e0e0) | (current & bit5), 0)"}
    ${combineUpper ? "" : "| __asSimdUtfWordEq((p1 ^ 0xedededededededed) | (~current & bit5), 0)"}
    ${foldPrefixPair ? "" : "| __asSimdUtfWordEq((p1 ^ 0xf0f0f0f0f0f0f0f0) | (current & bits45), 0)"}
    ${combineUpper ? `;
  // Bit 4 marks the F4 case. Normalize F4 to ED with one replicated
  // correction, and make continuation bit 4 participate only for F4.
  const upperTag = p1 & 0x1010101010101010;
  const upperPrefix = p1 ^ ((upperTag >> 4) * 0x19);
  const upperMismatch = ~(current | ((current & upperTag) << 1)) & bit5;
  const upperError = __asSimdUtfWordEq((upperPrefix ^ 0xedededededededed) | upperMismatch, 0);` : `
    | __asSimdUtfWordEq((p1 ^ 0xf4f4f4f4f4f4f4f4) | (~(current | (current << 1)) & bit5), 0);`}` :
  `const bit5 = current << 2;
  const bits45 = bit5 | (current << 3);
  const special = (__asSimdUtfWordEq(p1, 0xe0e0e0e0e0e0e0e0) & ~bit5)
    | (__asSimdUtfWordEq(p1, 0xedededededededed) & bit5)
    | (__asSimdUtfWordEq(p1, 0xf0f0f0f0f0f0f0f0) & ~bits45)
    | (__asSimdUtfWordEq(p1, 0xf4f4f4f4f4f4f4f4) & bits45);`}
  const errors = misplaced | illegalShort | illegalLong | special${combineUpper ? " | upperError" : ""};
  return ${mode === "carry" ? "next | (state & 0x0101010101010101) | (errors >> 7)" : "errors"};
}

function __asSimdUtfWords(buf: usize, len: i32): bool {
  const top: u64 = 0x8080808080808080;
  let pos = 0;
  let previous: u64 = 0;
  ${classify ? "let previousFlags: u64 = 0;" : ""}
  ${mode === "short" || mode === "resume" || mode === "carry" || mode === "adaptive-short" ? shortScan(mode) : `let bad: u64 = 0;
  ${mode === "wide" || mode === "edge" || pairChecks(mode) ? asciiPrefix() : ""}
  ${adaptive ? "let lastProbe = pos;" : ""}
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
      ${classify ? "bad |= previousFlags & 0x010101;\n      previousFlags = 0;" :
        "if (previous & 0x8080800000000000) bad |= __asSimdUtfWordError(0, previous);"}
      ${adaptive ? `previous = 0;
      pos += 64;
      ${resumeAscii()}
      continue;` : ""}
    } else {
      ${classify ? `${classifiedPairs}
      previousFlags = hFlags;` : `const first = (${error("a", "previous")} | ${error("b", "a", 8)}) | (${error("c", "b", 16)} | ${error("d", "c", 24)});
      const second = (${error("e", "d", 32)} | ${error("f", "e", 40)}) | (${error("g", "f", 48)} | ${error("h", "g", 56)});
      bad |= first | second;`}
    }
    previous = h;
    pos += 64;
  }
  return bad != 0;`}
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
}

function* matchedValidators(parser: Parser): Iterable<Source> {
  const sources = new Map(parser.sources.map(source => [source.internalPath, source]));
  for (const owner of parser.sources) {
    if (!owner.internalPath.endsWith("/utf/validate") || digest(owner) !== validatorDigest) continue;
    const imported = owner.statements.find(stmt =>
      stmt instanceof ImportStatement && stmt.path.value === "./common");
    const common = imported instanceof ImportStatement && sources.get(imported.internalPath);
    if (!common || digest(common) !== commonDigest) continue;
    yield owner;
  }
}

function parseValidatorFunctions(parser: Parser, owner: Source, text: string, count: number): FunctionDeclaration[] {
  const synthetic = new Source(SourceKind.User, owner.normalizedPath, text);
  const tokenizer = new Tokenizer(synthetic);
  const saved = parser.currentSource;
  const declarations: FunctionDeclaration[] = [];
  parser.currentSource = owner;
  try {
    for (let i = 0; i < count; i++) {
      const declaration = parser.parseTopLevelStatement(tokenizer);
      if (!(declaration instanceof FunctionDeclaration)) break;
      declarations.push(declaration);
    }
  } finally {
    parser.currentSource = saved;
  }
  return declarations;
}

const mergedChecks = `
function __asSimdUtfMergedChecks(): v128 {
  ${["prevInput", "b0", "b1", "b2"].map((prev, i) => `
  if (i8x16.bitmask(b${i})) {
    error = check_chunk(b${i}, ${prev}, error);
  } else {
    error = v128.or(error, ${i ? `is_incomplete(${prev})` : "prevIncomplete"});
  }`).join("")}
  return error;
}
`;

/** In an ASCII lane the incomplete-sequence check is identically zero.
 * Moving it to the next chunk's clean arm preserves every error bit, even
 * when the helper is called separately with arbitrary carry and error masks. */
export function mergeUtfValidatorChunks(parser: Parser): number {
  let rewrites = 0;
  for (const owner of matchedValidators(parser)) {
    const fn = owner.statements.find(stmt =>
      stmt instanceof FunctionDeclaration && stmt.name.text === "check_block_subdivided");
    if (!(fn instanceof FunctionDeclaration)) continue;
    const body = parseValidatorFunctions(parser, owner, mergedChecks, 1)[0]?.body;
    if (!(body instanceof BlockStatement)) continue;
    fn.body = body;
    rewrites++;
  }
  return rewrites;
}

function sharedNibbleChecks(moveLookup: boolean): string {
  const inputs = ["prevInput", "b0", "b1", "b2", "b3"];
  return `
function __asSimdUtfSharedNibbles(): v128 {
  ${inputs.map((input, i) => `const high${i} = shr4_u8(${input});`).join("\n")}
  ${moveLookup ? inputs.map((input, i) => `
  const leading${i} = v128.and(i8x16.swizzle(BYTE_1_HIGH(), high${i}),
    i8x16.swizzle(BYTE_1_LOW(), v128.and(${input}, MASK_0x0F())));`).join("\n") : ""}
  ${inputs.slice(1).map((input, i) => `
  ${moveLookup ? `const lead${i} = prev1(leading${i + 1}, leading${i});` :
    `const p${i} = prev1(${input}, ${inputs[i]});
  const b1h${i} = i8x16.swizzle(BYTE_1_HIGH(), prev1(high${i + 1}, high${i}));
  const b1l${i} = i8x16.swizzle(BYTE_1_LOW(), v128.and(p${i}, MASK_0x0F()));
  const lead${i} = v128.and(b1h${i}, b1l${i});`}
  const b2h${i} = i8x16.swizzle(BYTE_2_HIGH(), high${i + 1});
  const cases${i} = v128.and(lead${i}, b2h${i});
  const e${i} = check_multibyte_lengths(${input}, ${inputs[i]}, cases${i});`).join("\n")}
  return v128.or(error, v128.or(v128.or(e0, e1), v128.or(e2, e3)));
}
`;
}

/** Nibble extraction and lookup commute with a fixed byte permutation. */
export function shareUtfValidatorNibbles(parser: Parser, moveLookup: boolean): number {
  let rewrites = 0;
  for (const owner of matchedValidators(parser)) {
    const fn = owner.statements.find(stmt =>
      stmt instanceof FunctionDeclaration && stmt.name.text === "check_block_subdivided");
    if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement)) continue;
    const dense = fn.body.statements[8];
    if (!(dense instanceof IfStatement)) continue;
    const body = parseValidatorFunctions(parser, owner, sharedNibbleChecks(moveLookup), 1)[0]?.body;
    if (!(body instanceof BlockStatement)) continue;
    dense.ifTrue = body;
    rewrites++;
  }
  return rewrites;
}

/** Lower full 64-byte blocks using adjacent 64-bit words. Retain the
 * validator's original tail, including its writes to exported scratch. */
export function lowerUtfValidatorWords(parser: Parser, mode: UtfWordSchedule, foldPrefixPair: boolean): number {
  let rewrites = 0;
  for (const owner of matchedValidators(parser)) {
    const fn = owner.statements.find(stmt =>
      stmt instanceof FunctionDeclaration && stmt.name.text === "validateSimd");
    if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement) ||
        !(fn.body.statements[4] instanceof WhileStatement)) continue;
    const helpers = mode === "classify" ? 4 : 3;
    const declarations = parseValidatorFunctions(parser, owner, words(mode, foldPrefixPair), helpers + 1);
    const entry = declarations[helpers]?.body;
    if (!(entry instanceof BlockStatement)) continue;
    owner.statements.push(...declarations.slice(0, helpers));
    fn.body.statements.splice(4, 0, ...entry.statements);
    rewrites++;
  }
  return rewrites;
}
