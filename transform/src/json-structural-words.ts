// The word scanner reads the same spans as the SIMD scanner. Masks retain
// one bit per UTF-16 code unit, including for unaligned inputs and surrogates.
export const jsonStructuralWordHelpers = `
@inline
function __jsonWordZero(word: u64): u64 {
  const low: u64 = 0x7fff7fff7fff7fff;
  // The low 15 bits can be added without carrying across a lane. Include
  // the original sign bit so high UTF-16 values cannot match ASCII.
  return ~(((word & low) + low) | word) & 0x8000800080008000;
}

@inline
function __jsonWordBits(word: u64): u64 {
  return (((word >> 15) * 0x0001000200040008) >> 48) & 15;
}

@inline
function __jsonWordClasses(word: u64): u64 {
  const folded = word & 0xffdfffdfffdfffdf;
  const quotes = __jsonWordBits(__jsonWordZero(word ^ 0x0022002200220022));
  const slashes = __jsonWordBits(__jsonWordZero(word ^ 0x005c005c005c005c));
  const opens = __jsonWordBits(__jsonWordZero(folded ^ 0x005b005b005b005b));
  const closes = __jsonWordBits(__jsonWordZero(folded ^ 0x005d005d005d005d));
  return quotes | (slashes << 16) | (opens << 32) | (closes << 48);
}

@inline
function __jsonWordGroup(ptr: usize): u64 {
  return __jsonWordClasses(load<u64>(ptr)) |
    (__jsonWordClasses(load<u64>(ptr, 8)) << 4) |
    (__jsonWordClasses(load<u64>(ptr + 16)) << 8) |
    (__jsonWordClasses(load<u64>(ptr + 16, 8)) << 12);
}

@inline
function __jsonWordField(a: u64, b: u64, c: u64, d: u64, shift: i32): u64 {
  return ((a >> shift) & 0xffff) | (((b >> shift) & 0xffff) << 16) |
    (((c >> shift) & 0xffff) << 32) | (((d >> shift) & 0xffff) << 48);
}

@inline
function __jsonWordPackedClasses(word: u64): u64 {
  const folded = word & 0xffdfffdfffdfffdf;
  const quotes = __jsonWordZero(word ^ 0x0022002200220022);
  const slashes = __jsonWordZero(word ^ 0x005c005c005c005c);
  const opens = __jsonWordZero(folded ^ 0x005b005b005b005b);
  const closes = __jsonWordZero(folded ^ 0x005d005d005d005d);
  // Put the class bits at offsets 0, 4, 8 and 12 in each halfword.
  // The multiplier gathers one bit from each lane into each of the four
  // high nibbles. None of the shifted contributions overlap.
  const lanes = (quotes >> 15) | (slashes >> 11) | (opens >> 7) | (closes >> 3);
  return (lanes * 0x0001000200040008) >> 48;
}

@inline
function __jsonWordPackedGroup(ptr: usize): u64 {
  return __jsonWordPackedClasses(load<u64>(ptr)) |
    (__jsonWordPackedClasses(load<u64>(ptr, 8)) << 16) |
    (__jsonWordPackedClasses(load<u64>(ptr + 16)) << 32) |
    (__jsonWordPackedClasses(load<u64>(ptr + 16, 8)) << 48);
}

@inline
function __jsonWordPackNibbles(group: u64, shift: i32): u64 {
  const nibbles = (group >> shift) & 0x000f000f000f000f;
  return (nibbles * 0x0001001001001000) >> 48;
}

@inline
function __jsonWordPackedField(a: u64, b: u64, c: u64, d: u64, field: i32): u64 {
  const shift = field >> 2;
  return __jsonWordPackNibbles(a, shift) | (__jsonWordPackNibbles(b, shift) << 16) |
    (__jsonWordPackNibbles(c, shift) << 32) | (__jsonWordPackNibbles(d, shift) << 48);
}

@inline
function __jsonWordQuoteMask(word: u64): u64 {
  return __jsonWordBits(__jsonWordZero(word ^ 0x0022002200220022) |
    __jsonWordZero(word ^ 0x005c005c005c005c));
}

@inline
function __jsonWordEventMask(word: u64): u64 {
  const folded = word & 0xffdfffdfffdfffdf;
  return __jsonWordBits(__jsonWordZero(word ^ 0x0022002200220022) |
    __jsonWordZero(folded ^ 0x005b005b005b005b) | __jsonWordZero(folded ^ 0x005d005d005d005d));
}

@inline
function __jsonWordTerminator(code: u16): u32 {
  return u32(code == COMMA || code == BRACE_RIGHT || code == BRACKET_RIGHT ||
    code == 32 || <u16>(code - 9) <= 4);
}

@inline
function __jsonWordTerminatorMask(word: u64): u32 {
  return __jsonWordTerminator(<u16>word) | (__jsonWordTerminator(<u16>(word >> 16)) << 1) |
    (__jsonWordTerminator(<u16>(word >> 32)) << 2) | (__jsonWordTerminator(<u16>(word >> 48)) << 3);
}
`;

export const jsonStructuralWordQuotes = (group: string, field: string) => `    const a = ${group}(ptr), b = ${group}(ptr + 32);
    const c = ${group}(ptr + 64), d = ${group}(ptr + 96);
    const quotes = ${field}(a, b, c, d, 0);
`;

export const jsonStructuralWordEvents = (field: string) => `    const closingCandidates = ${field}(a, b, c, d, 48);
    let events = quotes | ${field}(a, b, c, d, 32) | closingCandidates;
`;
