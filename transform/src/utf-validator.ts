import {
  ASTBuilder, BlockStatement, CommonFlags, FunctionDeclaration, IfStatement, Parser,
  Source, SourceKind, Tokenizer, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { matchedValidators, Validator } from "./utf-validator-pattern.js";

export { matchedValidators };

function useNames(text: string, names: Partial<Validator["names"]>): string {
  const identifiers: Record<string, string> = { ...names };
  return text.replace(/[A-Za-z_$][\w$]*/g, key => Object.hasOwn(identifiers, key) ? identifiers[key] : key);
}

function vectorConstant(bytes: number[]): string {
  return `v128(${bytes.map(byte => byte < 128 ? byte : byte - 256).join(",")})`;
}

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

export const utfWordSchedules = ["grouped", "sparse", "wide", "edge", "short", "resume", "carry", "pairs", "adaptive", "adaptive-short", "lookback2", "lookback3", "upper-pair", "classify", "two-byte", "two-byte-entry"] as const;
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
  mode === "lookback2" || mode === "lookback3" || mode === "upper-pair" || mode === "classify" || mode === "two-byte";

function twoByteWordGroup(): string {
  return `
@inline function __asSimdUtfTwoByteWord(current: u64, lead: u64, precedingLead: u64): u64 {
  // On the short path, high-bit lanes are either continuations or
  // two-byte leads. Check the continuation and its obligation together.
  const required = (lead << 8) | (precedingLead >> 56);
  const wrongShape = (current ^ lead ^ required) & 0x8080808080808080;
  const illegal = __asSimdUtfWordEq(current & 0xfefefefefefefefe, 0xc0c0c0c0c0c0c0c0);
  return wrongShape | illegal;
}

@inline function __asSimdUtfTwoByteGroup(a: u64, b: u64, c: u64, d: u64, preceding: u64): u64 {
  const previousLead = preceding & (preceding << 1);
  const aLead = a & (a << 1), bLead = b & (b << 1), cLead = c & (c << 1), dLead = d & (d << 1);
  // The 111 prefix requires the general checks. The last three lanes
  // of the preceding word can still have obligations in this group.
  const incomingWide = previousLead & (preceding << 2) & 0x8080800000000000;
  const currentWide = ((aLead & (a << 2)) | (bLead & (b << 2)) |
    (cLead & (c << 2)) | (dLead & (d << 2))) & 0x8080808080808080;
  if ((incomingWide | currentWide) != 0) {
    return (__asSimdUtfWordError(a, preceding) | __asSimdUtfWordError(b, a)) |
      (__asSimdUtfWordError(c, b) | __asSimdUtfWordError(d, c));
  }
  return (__asSimdUtfTwoByteWord(a, aLead, previousLead) | __asSimdUtfTwoByteWord(b, bLead, aLead)) |
    (__asSimdUtfTwoByteWord(c, cLead, bLead) | __asSimdUtfTwoByteWord(d, dLead, cLead));
}
`;
}

function words(mode: UtfWordSchedule, foldPrefixPair: boolean): string {
  const lookback = mode === "lookback2" || mode === "lookback3";
  const combineUpper = mode === "upper-pair";
  const classify = mode === "classify";
  const twoByte = mode === "two-byte";
  const adaptive = mode === "adaptive" || combineUpper || lookback || classify || twoByte;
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
${twoByte ? twoByteWordGroup() : ""}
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
      previousFlags = hFlags;` : twoByte ? `bad |= __asSimdUtfTwoByteGroup(a, b, c, d, previous) |
        __asSimdUtfTwoByteGroup(e, f, g, h, d);` : `const first = (${error("a", "previous")} | ${error("b", "a", 8)}) | (${error("c", "b", 16)} | ${error("d", "c", 24)});
      const second = (${error("e", "d", 32)} | ${error("f", "e", 40)}) | (${error("g", "f", 48)} | ${error("h", "g", 56)});
      bad |= first | second;`}
    }
    previous = h;
    pos += 64;
  }
  return bad != 0;`}
}
`;
}

const wordBounds = `
function __asSimdUtfTailIsAscii(tail: usize, remaining: i32): bool {
  let pos: i32 = 0;
  while (pos + 8 <= remaining) {
    if (load<u64>(tail + <usize>pos) & 0x8080808080808080) return false;
    pos += 8;
  }
  while (pos < remaining) {
    if (load<u8>(tail + <usize>pos) & 0x80) return false;
    ++pos;
  }
  return true;
}

function __asSimdUtfPadBeforeTrap(buf: usize, len: i32, limit: u64): bool {
  // The original driver touches no writable memory while loading full
  // blocks. Its signed loop also traps before the tail when pos + 64 wraps.
  const prefix = len & ~63;
  const end = <u64>buf + <u32>prefix;
  if (len > 0x7fffffbf || (prefix != 0 && end > limit)) return false;

  // For short ASCII tails, the source probes before clearing scratch.
  // Incomplete leads and a dirty probe take the zero-pad-and-copy route.
  const tail = <usize>end;
  const remaining = len - prefix;
  return !(remaining <= 16 && (prefix == 0 ||
      (load<u8>(tail - 3) < 0xf0 && load<u8>(tail - 2) < 0xe0 && load<u8>(tail - 1) < 0xc0)) &&
      __asSimdUtfTailIsAscii(tail, remaining));
}
`;

function wordDispatch(scan: string, names: Validator["names"], scratch: string): string {
  return useNames(`
function __asSimdUtfValidateWordBody(buf: usize, len: i32, __asSimdUtfFits: bool): bool { return false; }

function __asSimdUtfEntryBounds(buf: usize, len: i32): bool {
  const __asSimdUtfLimit = <u64>memory.size() << 16;
  const __asSimdUtfFits = <u64>buf + <u32>len <= __asSimdUtfLimit;
  // At 4 GiB, the source can wrap between vector blocks. Leave that
  // case to the original driver instead of assuming a linear-span trap.
  if (!__asSimdUtfFits && len > 0 && __asSimdUtfLimit < 0x100000000) {
    if (__asSimdUtfPadBeforeTrap(buf, len, __asSimdUtfLimit))
      memory.fill(__asSimdUtfScratchBinding, 0, 64);
    return load<u8>(<usize>__asSimdUtfLimit) == 0;
  }
  return __asSimdUtfValidateWordBody(buf, len, __asSimdUtfFits);
}

function __asSimdUtfDispatchWords(): void {
  if (len >= 64 && len <= 0x7fffffbf && __asSimdUtfFits) {
    pos = len & ~63;
    const __asSimdUtfFailed = ${scan};
    prevInput = v128.load(buf + <usize>pos - 16);
    prevIncomplete = is_incomplete(prevInput);
    error = v128.splat<u8>(__asSimdUtfFailed ? 1 : 0);
  }
}
`, names).replace("__asSimdUtfScratchBinding", scratch);
}

function twoByteEntry(): string {
  const words = Array.from({ length: 8 }, (_, i) => `word${i}`);
  const nonAscii = words.map((word, i) => `((${word} & top) >> ${i})`).join(" | ");
  const wider = words.map(word => `(${word} & (${word} << 1) & (${word} << 2))`).join(" | ");
  return `
@inline function __asSimdUtfTwoByteSample(ptr: usize): bool {
  const top: u64 = 0x8080808080808080;
  ${words.map((word, i) => `const ${word} = load<u64>(ptr, ${i * 8});`).join("\n  ")}
  if (popcnt<u64>(${nonAscii}) < 12) return false;
  return ((${wider}) & top) == 0;
}

function __asSimdUtfUseTwoByte(buf: usize, len: i32): bool {
  // The caller has already proved the input span. For these lengths
  // there are at least 64 bytes after the final sample position.
  if (len < 65536) return false;
  const step = usize(len >>> 3);
  let hits = 0;
  for (let index: usize = 1; index < 8; ++index) {
    if (__asSimdUtfTwoByteSample(buf + index * step) && ++hits == 2) return true;
  }
  return false;
}
`;
}

function orVectors(terms: string[]): string {
  if (terms.length === 1) return terms[0];
  const middle = terms.length >> 1;
  return `v128.or(${orVectors(terms.slice(0, middle))}, ${orVectors(terms.slice(middle))})`;
}

/** Prove a group of complete characters before skipping the general validator. */
function fixedUtfTiles(entry: boolean, names: Validator["names"]): string {
  const phases = [0, 1, 2].map(phase => {
    const mask = [], tag = [];
    for (let lane = 0; lane < 16; lane++) {
      const lead = (lane + 16 * phase) % 3 === 0;
      mask.push(lead ? 240 : 192);
      tag.push(lead ? 224 : 128);
    }
    return `if (phase == ${phase}) {
      mask = ${vectorConstant(mask)};
      tag = ${vectorConstant(tag)};
    }`;
  });
  const pairMask = vectorConstant(Array.from({ length: 16 }, (_, i) => i % 2 === 0 ? 224 : 192));
  const pairTag = vectorConstant(Array.from({ length: 16 }, (_, i) => i % 2 === 0 ? 192 : 128));
  const blocks = Array.from({ length: 12 }, (_, i) =>
    i < 4 ? `b${i}` : i === 11 ? "last" : `v128.load(ptr, ${i * 16})`);
  const fixed = (width: 2 | 3) => orVectors(blocks.map((block, i) =>
    width === 2 ? `__asSimdUtfPairErrors(${block})` : `__asSimdUtfTripleErrors(${block}, ${i % 3})`));
  const helpers = `
@inline function __asSimdUtfPairErrors(input: v128): v128 {
  const mask = ${pairMask};
  const tag = ${pairTag};
  const overlong = i8x16.eq(v128.and(input, i8x16.splat(-2)), i8x16.splat(-64));
  return v128.or(v128.xor(v128.and(input, mask), tag), overlong);
}
@inline function __asSimdUtfTripleErrors(input: v128, phase: i32): v128 {
  let mask = i8x16.splat(0), tag = i8x16.splat(0);
  ${phases.join(" else ")}
  // E0 and ED need additional second-byte limits. The general path handles them.
  const exceptions = v128.or(i8x16.eq(input, i8x16.splat(-32)), i8x16.eq(input, i8x16.splat(-19)));
  return v128.or(v128.xor(v128.and(input, mask), tag), exceptions);
}
@inline function __asSimdUtfFixedPairs(ptr: usize, b0: v128, b1: v128, b2: v128, b3: v128, last: v128): bool {
  return !v128.any_true(${fixed(2)});
}
@inline function __asSimdUtfFixedTriples(ptr: usize, b0: v128, b1: v128, b2: v128, b3: v128, last: v128): bool {
  return !v128.any_true(${fixed(3)});
}
`;
  if (entry) return helpers + `
function __asSimdUtfFixedPrefix(buf: usize, len: i32): i32 {
  if (len < 384 || len > 0x7fffffbf ||
      u64(buf) + u32(len) > (u64(memory.size()) << 16)) return 0;
  const lead = load<u8>(buf);
  if (lead < 0xc2 || lead >= 0xf0) return 0;
  const pairs = lead < 0xe0;
  const next = load<u8>(buf, 192);
  if (next < 0xc2 || next >= 0xf0 || (next < 0xe0) != pairs) return 0;
  let pos = 0;
  while (pos <= len - 192) {
    const ptr = buf + usize(pos);
    const b0 = v128.load(ptr), b1 = v128.load(ptr, 16);
    const b2 = v128.load(ptr, 32), b3 = v128.load(ptr, 48);
    const last = v128.load(ptr, 176);
    if (pairs ? !__asSimdUtfFixedPairs(ptr, b0, b1, b2, b3, last) :
        !__asSimdUtfFixedTriples(ptr, b0, b1, b2, b3, last)) break;
    pos += 192;
  }
  return pos;
}
` + useNames(`
function __asSimdUtfFixedEntry(): void {
  pos = __asSimdUtfFixedPrefix(buf, len);
  if (pos) prevInput = v128.load(buf + usize(pos) - 16);
}
`, names);
  return helpers + useNames(`
function __asSimdUtfFixedState(): void {
  const __fixedLimit = len >= 192 && len <= 0x7fffffbf &&
    u64(buf) + u32(len) <= (u64(memory.size()) << 16) ? len - 192 : -1;
  let __fixedRetry = 0;
}
function __asSimdUtfFixedDispatch(): void {
  let __fixed = false;
  if (pos <= __fixedLimit && pos >= __fixedRetry) {
    const __lead = i8x16.extract_lane_u(b0, 0);
    if (__lead >= 0xc2 && __lead <= 0xef && !v128.any_true(prevIncomplete)) {
      const __last = v128.load(basePtr, 176);
      __fixed = __lead < 0xe0 ? __asSimdUtfFixedPairs(basePtr, b0, b1, b2, b3, __last) :
        __asSimdUtfFixedTriples(basePtr, b0, b1, b2, b3, __last);
      if (__fixed) {
        b3 = __last;
        pos += 128;
      }
    }
    if (!__fixed) __fixedRetry = pos + 128;
  }
  if (!__fixed) {}
}
`, names);
}

function latinUtfTiles(names: Validator["names"]): string {
  const vectors = ["b0", "b1", "b2", "b3"];
  const joinFlags = (term: (name: string) => string) => vectors
    .map((name, i) => `(u64(${term(name)}) << ${i * 16})`).join(" | ");
  return `
@inline function __asSimdUtfLatinSpecial(input: v128): v128 {
  const overlong = i8x16.eq(v128.and(input, i8x16.splat(-2)), i8x16.splat(-64));
  return v128.or(overlong, i8x16.ge_u(input, i8x16.splat(-32)));
}
@inline function __asSimdUtfLatinTile(b0: v128, b1: v128, b2: v128, b3: v128,
  previous: v128, incomplete: v128): bool {
  const special = v128.or(
    v128.or(__asSimdUtfLatinSpecial(b0), __asSimdUtfLatinSpecial(b1)),
    v128.or(__asSimdUtfLatinSpecial(b2), __asSimdUtfLatinSpecial(b3)));
  if (v128.any_true(special)) return false;
  const tail = i32x4.extract_lane(incomplete, 3);
  if (tail) {
    const last = i8x16.extract_lane_u(previous, 15);
    if ((tail & 0xffffff) || last < 0xc2 || last >= 0xe0) return false;
  }
  const high = ${joinFlags(name => `i8x16.bitmask(${name})`)};
  const leading = ${joinFlags(name => `i8x16.bitmask(i8x16.ge_u(${name}, i8x16.splat(-64)))`)};
  // Reject missing and stray continuations. A lead at the last byte is
  // carried by the caller's original is_incomplete check.
  return (high ^ leading) == ((leading << 1) | u64(tail != 0));
}
` + useNames(`
function __asSimdUtfLatinState(): void {
  let __latinRetry = 0;
}
function __asSimdUtfLatinDispatch(): void {
  if (pos < __latinRetry || !__asSimdUtfLatinTile(b0, b1, b2, b3, prevInput, prevIncomplete)) {
    if (pos >= __latinRetry && pos <= 0x7ffffeff) __latinRetry = pos + 256;
  }
  prevIncomplete = is_incomplete(b3);
}
`, names);
}

const fixedEntryCall = `
function __asSimdUtfValidateGeneral(buf: usize, len: i32): bool { return false; }
function __asSimdUtfFixedEntryCall(buf: usize, len: i32): bool {
  let __asSimdUtfDone = 0;
  if (len >= 384 && len <= 0x7fffffbf && u64(buf) + u32(len) <= (u64(memory.size()) << 16)) {
    const __asSimdUtfLead = load<u8>(buf);
    if (__asSimdUtfLead >= 0xc2 && __asSimdUtfLead < 0xf0) __asSimdUtfDone = __asSimdUtfFixedPrefix(buf, len);
  }
  if (__asSimdUtfDone == len && __asSimdUtfDone != 0) return true;
  return __asSimdUtfValidateGeneral(buf + usize(__asSimdUtfDone), len - __asSimdUtfDone);
}
`;

const latinSampleVectors = Array.from({ length: 8 }, (_, i) => `b${i}`);
const latinEntryCall = `
function __asSimdUtfValidateGeneral(buf: usize, len: i32): bool { return false; }
function __asSimdUtfLatinSample(ptr: usize): bool {
  ${latinSampleVectors.map((name, i) => `const ${name} = v128.load(ptr, ${i * 16});`).join("\n  ")}
  if (!i8x16.bitmask(${orVectors(latinSampleVectors)})) return false;
  if (v128.any_true(${orVectors(latinSampleVectors.map(name => `i8x16.ge_u(${name}, i8x16.splat(-32))`))})) return false;
  return ${latinSampleVectors.map(name => `popcnt(i8x16.bitmask(${name}))`).join(" + ")} >= 24;
}
function __asSimdUtfLatinEntry(buf: usize, len: i32): bool {
  if (len >= 65536 && len <= 0x7fffffbf &&
      u64(buf) + u32(len) <= (u64(memory.size()) << 16)) {
    const __asSimdUtfStep = usize(len >>> 3);
    let __asSimdUtfHits = 0;
    for (let __asSimdUtfSample = 1; __asSimdUtfSample < 8; ++__asSimdUtfSample) {
      if (__asSimdUtfLatinSample(buf + usize(__asSimdUtfSample) * __asSimdUtfStep) && ++__asSimdUtfHits == 2)
        return __asSimdUtfValidateLatin(buf, len);
    }
  }
  return __asSimdUtfValidateGeneral(buf, len);
}
`;

function installLatinTile(fn: FunctionDeclaration, state: BlockStatement, dirty: BlockStatement): boolean {
  if (!(fn.body instanceof BlockStatement)) return false;
  const loop = fn.body.statements.find(stmt => stmt instanceof WhileStatement);
  if (!loop || !(loop.body instanceof BlockStatement)) return false;
  const dispatch = loop.body.statements.find(stmt => stmt instanceof IfStatement);
  const fallback = dirty.statements[0];
  if (!(dispatch instanceof IfStatement) || !(dispatch.ifFalse instanceof BlockStatement) ||
      !(fallback instanceof IfStatement) || !(fallback.ifTrue instanceof BlockStatement)) return false;
  // Both arms compute the same carry after b3.
  fallback.ifTrue.statements.push(...dispatch.ifFalse.statements.slice(0, -1));
  dispatch.ifFalse = dirty;
  fn.body.statements.splice(fn.body.statements.indexOf(loop), 0, ...state.statements);
  return true;
}

export function specializeUtfValidatorTiles(parser: Parser, validators: readonly Validator[], mode: string | undefined): number {
  const latinEntry = mode === "latin-entry";
  const latin = latinEntry || mode === "latin";
  const entryCall = mode === "entry-call";
  const entry = entryCall || mode === "entry";
  let rewrites = 0;
  const rewritten = new Map<Source, number>();
  for (const { source: owner, fn, loop, dispatch, last, names } of validators) {
    if (!(fn.body instanceof BlockStatement) || !(dispatch.ifFalse instanceof BlockStatement)) continue;
    const slot = rewritten.get(owner) ?? 0;
    rewritten.set(owner, slot + 1);
    const helpers = latin ? 2 : entry ? 5 : 4;
    const declarations = parseValidatorFunctions(parser, owner, latin ? latinUtfTiles(names) : fixedUtfTiles(entry, names),
      helpers + (entry ? 1 : 2), slot);
    const params = { buf: names.buf, len: names.len };
    if (entryCall) {
      const [general, guarded] = parseValidatorFunctions(parser, owner, useNames(fixedEntryCall, params), 2, slot);
      if (declarations.length !== helpers + 1 || !general || !(guarded?.body instanceof BlockStatement)) continue;
      // A successful prefix consumes complete characters and whole
      // validator blocks. The suffix keeps the original scratch layout.
      general.body = fn.body;
      fn.body = guarded.body;
      owner.statements.push(...declarations.slice(0, helpers), general);
      rewrites++;
      continue;
    }
    const state = declarations[helpers]?.body, dirty = declarations[helpers + 1]?.body;
    if (entry && state instanceof BlockStatement) {
      fn.body.statements.splice(fn.body.statements.indexOf(loop), 0, ...state.statements);
      owner.statements.push(...declarations.slice(0, helpers));
      rewrites++;
      continue;
    }
    if (!(state instanceof BlockStatement) || !(dirty instanceof BlockStatement)) continue;
    if (latinEntry) {
      // Keep the original loop intact for documents that miss the probe.
      const [candidate] = parseValidatorFunctions(parser, owner,
        `function __asSimdUtfValidateLatin(${params.buf}: usize, ${params.len}: i32): bool ${ASTBuilder.build(fn.body)}`, 1, slot);
      const [general, sample, guarded] = parseValidatorFunctions(parser, owner, useNames(latinEntryCall, params), 3, slot);
      if (!candidate || !general || !sample || !(guarded?.body instanceof BlockStatement) ||
          !installLatinTile(candidate, state, dirty)) continue;
      general.body = fn.body;
      fn.body = guarded.body;
      owner.statements.push(...declarations.slice(0, helpers), candidate, sample, general);
      rewrites++;
      continue;
    }
    if (latin) {
      if (!installLatinTile(fn, state, dirty)) continue;
      owner.statements.push(...declarations.slice(0, helpers));
      rewrites++;
      continue;
    }
    const fallback = dirty.statements[2];
    if (!(fallback instanceof IfStatement)) continue;
    fallback.ifTrue = dispatch.ifFalse;
    const lastValue = last.declarations[0];
    lastValue.flags = (lastValue.flags & ~CommonFlags.Const) | CommonFlags.Let;
    dispatch.ifFalse = dirty;
    fn.body.statements.splice(fn.body.statements.indexOf(loop), 0, ...state.statements);
    owner.statements.push(...declarations.slice(0, helpers));
    rewrites++;
  }
  return rewrites;
}

function parseValidatorFunctions(parser: Parser, owner: Source, text: string, count: number, slot: number): FunctionDeclaration[] {
  const helpers = slot ? text.replace(/\b__asSimdUtf\w+/g, name => `${name}_${slot}`) : text;
  const synthetic = new Source(SourceKind.User, owner.normalizedPath, helpers);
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

/** Lower full 64-byte blocks using adjacent 64-bit words. Retain the
 * validator's original tail, including its writes to exported scratch. */
export function lowerUtfValidatorWords(parser: Parser, mode: UtfWordSchedule, foldPrefixPair: boolean,
  fallback: UtfWordSchedule = "adaptive"): number {
  const gated = mode === "two-byte-entry";
  const general = gated ? fallback : mode;
  const helpers = (general === "two-byte" ? 5 : general === "classify" ? 4 : 3) + (gated ? 7 : 0) + 2;
  let rewrites = 0;
  const rewritten = new Map<Source, number>();
  for (const { source: owner, fn, loop, names, scratch } of [...matchedValidators(parser)]) {
    if (!(fn.body instanceof BlockStatement)) continue;
    const slot = rewritten.get(owner) ?? 0;
    rewritten.set(owner, slot + 1);
    const candidate = gated ? words("two-byte", foldPrefixPair).replaceAll("__asSimdUtf", "__asSimdUtfShort") +
      twoByteEntry() : "";
    const scan = gated ? "__asSimdUtfUseTwoByte(buf, len) ? __asSimdUtfShortWords(buf, pos) : __asSimdUtfWords(buf, pos)"
      : "__asSimdUtfWords(buf, pos)";
    const body = words(general, foldPrefixPair) + candidate + wordBounds + wordDispatch(scan, names, scratch);
    const declarations = parseValidatorFunctions(parser, owner, body, helpers + 3, slot);
    const [ordinary, bounds, entry] = declarations.slice(helpers);
    if (!ordinary || !(bounds?.body instanceof BlockStatement) || !(entry?.body instanceof BlockStatement)) continue;
    ordinary.body = fn.body;
    fn.body.statements.splice(fn.body.statements.indexOf(loop), 0, ...entry.body.statements);
    // A scalar wrapper traps before the original driver allocates boxes
    // or reserves a stack frame for their GC roots.
    fn.body = bounds.body;
    owner.statements.push(...declarations.slice(0, helpers + 1));
    rewrites++;
  }
  return rewrites;
}
