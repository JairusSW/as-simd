import { V128Fallback } from "./value";
import { rememberHighWord, v128_swar } from "./fallback";
import { i8x8 } from "../v64/lanes";
import { i64x2_swar, remember_i8x16_high, remember_i16x8_high, remember_i32x4_high } from "./lanes";
export { i8x16_swar, i16x8_swar, i32x4_swar, i64x2_swar } from "./lanes";
export { remember_i32x4_high } from "./lanes";
export { remember_i16x8_high } from "./lanes";
export { remember_i8x16_high } from "./lanes";
export { v128_swar as lane } from "./fallback";
export { v64 as packedWord } from "../v64/value";

@inline export function reverse32(value: u32): u32 {
  return bswap(value);
}

@inline export function reverse64(value: u64): u64 {
  return bswap(value);
}

@inline export function reverse16Quads(value: u64): u64 {
  const mask: u64 = 0x00ff00ff00ff00ff;
  return ((value & mask) << 8) | ((value >> 8) & mask);
}

@inline export function exchangeWordFields(value: u64, distance: u32, mask: u64): u64 {
  const changed = (value ^ (value >> distance)) & mask;
  return value ^ changed ^ (changed << distance);
}

@inline export function rotatePackedWord(value: u64, distance: u32): u64 {
  return rotr(value, distance);
}

@inline export function reverse32Pair(value: u64): u64 {
  return rotr(bswap(value), 32);
}

@inline export function exchangeBytePairs(value: u64): u64 {
  const halfwords: u64 = 0x0000ffff0000ffff;
  const paired = reverse16Quads(value);
  return ((paired & halfwords) << 16) | ((paired >> 16) & halfwords);
}

@inline export function exchangeByteWord(value: u64): u64 {
  return rotr(exchangeBytePairs(value), 32);
}

@inline export function spreadBytes32(value: u32): u64 {
  let word = u64(value);
  word = (word | (word << 16)) & 0x0000ffff0000ffff;
  return (word | (word << 8)) & 0x00ff00ff00ff00ff;
}

@inline function extendBytes32<T>(value: u32): u64 {
  const word = spreadBytes32(value);
  if (!isSigned<T>()) return word;
  const signs = word & 0x0080008000800080;
  // Shift each sign within its own halfword before subtracting so no
  // lane borrows from a neighbor. The final shift fills bits 8..15.
  return word | (((signs << 8) - signs) << 1);
}

@inline export function widenLoadedBytes<T>(value: u64): u64 {
  const lo = extendBytes32<T>(u32(value));
  const hi = extendBytes32<T>(u32(value >> 32));
  remember_i16x8_high(hi);
  return v128_swar(lo, hi);
}

@inline export function gatherEvenBytes(word: u64): u32 {
  word &= 0x00ff00ff00ff00ff;
  word = (word | (word >> 8)) & 0x0000ffff0000ffff;
  return u32(word | (word >> 16));
}

@inline function separateStereoWord(word: u64): u64 {
  let moved = (word ^ (word >> 8)) & 0x0000ff000000ff00;
  word ^= moved ^ (moved << 8);
  moved = (word ^ (word >> 16)) & 0x00000000ffff0000;
  return word ^ moved ^ (moved << 16);
}

@inline export function splitStereoWords(
  first: usize, second: usize, a: usize, b: usize,
  oddFirst: bool, firstLaneScratch: bool, secondLaneScratch: bool,
): void {
  const al = load<u64>(a), ah = load<u64>(a, 8);
  remember(ah);
  const bl = load<u64>(b), bh = load<u64>(b, 8);
  remember(bh);
  const a0 = separateStereoWord(al), a1 = separateStereoWord(ah);
  const b0 = separateStereoWord(bl), b1 = separateStereoWord(bh);
  const evenLo = u64(u32(a0)) | (a1 << 32), oddLo = (a0 >> 32) | (a1 & 0xffffffff00000000);
  const evenHi = u64(u32(b0)) | (b1 << 32), oddHi = (b0 >> 32) | (b1 & 0xffffffff00000000);
  const firstHi = oddFirst ? oddHi : evenHi;
  if (firstLaneScratch) remember_i8x16_high(firstHi);
  else remember(firstHi);
  write(first, oddFirst ? oddLo : evenLo, firstHi);
  const secondHi = oddFirst ? evenHi : oddHi;
  if (secondLaneScratch) remember_i8x16_high(secondHi);
  else remember(secondHi);
  write(second, oddFirst ? evenLo : oddLo, secondHi);
}

@inline function separateStereoHalfword(word: u64): u64 {
  const moved = (word ^ (word >> 16)) & 0x00000000ffff0000;
  return word ^ moved ^ (moved << 16);
}

@inline export function splitStereoHalfwords(
  first: usize, second: usize, a: usize, b: usize,
  oddFirst: bool, firstLaneScratch: bool, secondLaneScratch: bool, shiftedA: bool, shiftedB: bool,
): void {
  const al = shiftedA ? load<u64>(a, 16) : load<u64>(a);
  const ah = shiftedA ? load<u64>(a, 24) : load<u64>(a, 8);
  remember(ah);
  const bl = shiftedB ? load<u64>(b, 16) : load<u64>(b);
  const bh = shiftedB ? load<u64>(b, 24) : load<u64>(b, 8);
  remember(bh);
  const a0 = separateStereoHalfword(al), a1 = separateStereoHalfword(ah);
  const b0 = separateStereoHalfword(bl), b1 = separateStereoHalfword(bh);
  const evenLo = u64(u32(a0)) | (a1 << 32), oddLo = (a0 >> 32) | (a1 & 0xffffffff00000000);
  const evenHi = u64(u32(b0)) | (b1 << 32), oddHi = (b0 >> 32) | (b1 & 0xffffffff00000000);
  const firstHi = oddFirst ? oddHi : evenHi;
  if (firstLaneScratch) remember_i16x8_high(firstHi);
  else remember(firstHi);
  write(first, oddFirst ? oddLo : evenLo, firstHi);
  const secondHi = oddFirst ? evenHi : oddHi;
  if (secondLaneScratch) remember_i16x8_high(secondHi);
  else remember(secondHi);
  write(second, oddFirst ? evenLo : oddLo, secondHi);
}

@inline export function broadcastProduct(word: u64, factor: u64, bias: u64): u64 {
  const even: u64 = 0x0000ffff0000ffff;
  // A 16-bit product plus a 16-bit bias still fits one 32-bit slot.
  return ((((word & even) * factor) + (bias & even)) & even) |
    ((((word & ~even) * factor) + (bias & ~even)) & ~even);
}

@inline export function broadcastProduct32(word: u64, factor: u64): u64 {
  const high: u64 = 0xffffffff00000000;
  return ((word * factor) & ~high) | (((word & high) * factor) & high);
}

@inline export function multiplyBroadcast(
  lo: u64, hi: u64, coefficient: u64, bias: u64 = 0,
): u64 {
  return affineBroadcast(lo, hi, coefficient, bias, bias, false);
}

@inline export function affineBroadcast(
  lo: u64, hi: u64, coefficient: u64, biasLo: u64, biasHi: u64, negate: bool,
): u64 {
  const factor = u64(u16(negate ? 0 - coefficient : coefficient));
  const high = broadcastProduct(hi, factor, biasHi);
  remember_i16x8_high(high);
  return v128_swar(broadcastProduct(lo, factor, biasLo), high);
}

@inline function shiftedBroadcastProduct<T, TLeft>(word: u64, factor: u64, bias: u64, shift: i32): u64 {
  const even: u64 = 0x0000ffff0000ffff;
  // Select only the product bits that survive both truncation and shifting.
  const kept = isBoolean<TLeft>() ? even & (even >> shift) : even & (even << shift);
  const shiftedEven = (((word & even) * factor) + (bias & even)) & kept;
  const shiftedOdd = (((word & ~even) * factor) + (bias & ~even)) & (kept << 16);
  const lanes = shiftedEven | shiftedOdd;
  if (isBoolean<TLeft>()) return lanes << shift;
  const result = lanes >> shift;
  if (!isSigned<T>()) return result;
  const sign = result & (0x8000800080008000 >> shift);
  // Each sign bit stays in its own lane while filling the vacant high bits.
  return result | (((sign << shift) - sign) << 1);
}

@inline export function affineBroadcastShift<T, TLeft>(
  lo: u64, hi: u64, coefficient: u64, biasLo: u64, biasHi: u64, negate: bool, amount: i32,
): u64 {
  const factor = u64(u16(negate ? 0 - coefficient : coefficient));
  const shift = amount & 15;
  const high = shiftedBroadcastProduct<T, TLeft>(hi, factor, biasHi, shift);
  remember_i16x8_high(high);
  return v128_swar(shiftedBroadcastProduct<T, TLeft>(lo, factor, biasLo, shift), high);
}


@inline export function low(ptr: usize): u64 {
  return load<u64>(ptr);
}


@inline export function high(ptr: usize): u64 {
  return load<u64>(ptr, 8);
}


@inline export function remember(hi: u64): void {
  rememberHighWord(hi);
}

@inline export function float32(word: u64, shift: i32): f32 {
  return reinterpret<f32>(u32(word >> shift));
}

@inline export function float64(word: u64): f64 {
  return reinterpret<f64>(word);
}

@inline export function packFloat32(lo: f32, hi: f32): u64 {
  return u64(reinterpret<u32>(lo)) | (u64(reinterpret<u32>(hi)) << 32);
}

@inline export function packFloat64(value: f64): u64 {
  return reinterpret<u64>(value);
}

export namespace FloatOps {
  @inline export function narrowCode<T>(code: i32): u64 {
    const sign = isSigned<T>();
    const limit = sizeof<T>() == 1 ? (sign ? 127 : 255) : (sign ? 32767 : 65535);
    const narrowed = min<i32>(max<i32>(code, sign ? -limit - 1 : 0), limit);
    return sign ? u64(u32(narrowed) & (sizeof<T>() == 1 ? 255 : 65535)) : u64(narrowed);
  }
  @inline export function minLane<T>(a: T, b: T): T { return min<T>(a, b); }
  @inline export function maxLane<T>(a: T, b: T): T { return max<T>(a, b); }
  @inline export function pminLane<T>(a: T, b: T): T { return select<T>(b, a, b < a); }
  @inline export function pmaxLane<T>(a: T, b: T): T { return select<T>(b, a, b > a); }
  @inline export function absLane<T>(a: T): T { return abs<T>(a); }
  @inline export function sqrtLane<T>(a: T): T { return sqrt<T>(a); }
  @inline export function ceilLane<T>(a: T): T { return ceil<T>(a); }
  @inline export function floorLane<T>(a: T): T { return floor<T>(a); }
  @inline export function truncLane<T>(a: T): T { return trunc<T>(a); }
  @inline export function nearestLane<T>(a: T): T { return nearest<T>(a); }
}

@inline export function write(ptr: usize, lo: u64, hi: u64): void {
  v128_swar.store(ptr, lo, hi);
}

@inline function laneTop<T>(): u64 {
  if (sizeof<T>() == 1) return 0x8080808080808080;
  if (sizeof<T>() == 2) return 0x8000800080008000;
  return 0x8000000080000000;
}

@inline function quarterBlendWord<T, Multiply>(a: u64, b: u64, bias: u32): u64 {
  const sign = isSigned<T>() ? laneTop<T>() : 0;
  a ^= sign;
  b ^= sign;
  if (isBoolean<Multiply>()) {
    const width = sizeof<T>() * 8;
    const even: u64 = sizeof<T>() == 1 ? 0x00ff00ff00ff00ff : 0x0000ffff0000ffff;
    const round: u64 = u64(bias) * (sizeof<T>() == 1 ? 0x0001000100010001 : 0x0000000100000001);
    // Each wide lane holds 3*a + b + bias even for maximum input codes.
    const lo = 3 * (a & even) + (b & even) + round;
    const hi = 3 * ((a >> width) & even) + ((b >> width) & even) + round;
    return (((lo >> 2) & even) | ((hi << (width - 2)) & ~even)) ^ sign;
  }
  const lowBits: u64 = sizeof<T>() == 1 ? 0x0101010101010101 : 0x0001000100010001;
  // The half-differences fit their original lanes without carry or
  // borrow. Each stage chooses its rounding at compile time.
  const inner = (((a ^ b) & ~lowBits) >> 1);
  const mean = (bias & 1) != 0 ? (a | b) - inner : (a & b) + inner;
  const outer = (((a ^ mean) & ~lowBits) >> 1);
  return ((bias & 2) != 0 ? (a | mean) - outer : (a & mean) + outer) ^ sign;
}

@inline export function quarterBlend<T, Multiply>(aLo: u64, aHi: u64, bLo: u64, bHi: u64, bias: u32 = 2): u64 {
  return publishLanePair<T>(quarterBlendWord<T, Multiply>(aLo, bLo, bias), quarterBlendWord<T, Multiply>(aHi, bHi, bias));
}

@inline export function unbiasPackedDot<T>(biased: u64, bias: u64): u64 {
  const top = laneTop<T>();
  // The bias is at most the sign bit, which absorbs the lane's borrow.
  return ((biased | top) - bias) ^ (~biased & top);
}

@inline export function unbiasByteDot<T>(biased: u64, bias: u64): u64 {
  return unbiasPackedDot<T>(biased, bias);
}

@inline export function unbiasDotOffset(biased: u64, bias: u64): u64 {
  const top: u64 = 0x8000000080000000;
  // An explicit offset may put the correction above the sign bit.
  // Restore that bit independently of the low subtraction.
  return ((biased | top) - (bias & ~top)) ^ ((~biased & top) ^ (bias & top));
}

@inline export function publishLanePair<T>(lo: u64, hi: u64): u64 {
  if (sizeof<T>() == 1) remember_i8x16_high(hi);
  else if (sizeof<T>() == 2) remember_i16x8_high(hi);
  else remember_i32x4_high(hi);
  return v128_swar(lo, hi);
}

@inline function pairwiseSumWord<T>(input: u64): u64 {
  const byte = sizeof<T>() == 1;
  const mask: u64 = byte ? 0x00ff00ff00ff00ff : 0x0000ffff0000ffff;
  const width = byte ? 8 : 16;
  const centered = isSigned<T>() ? input ^ laneTop<T>() : input;
  const sum = (centered & mask) + ((centered >> width) & mask);
  if (!isSigned<T>()) return sum;
  // Recentering adds 2^width to each pair. The widened sign bit
  // prevents the correction from borrowing into its neighbor.
  const correction: u64 = byte ? 0x0100010001000100 : 0x0001000000010000;
  const top: u64 = byte ? 0x8000800080008000 : 0x8000000080000000;
  return ((sum | top) - correction) ^ top;
}

@inline export function pairwiseSum<T>(lo: u64, hi: u64): u64 {
  const low = pairwiseSumWord<T>(lo), high = pairwiseSumWord<T>(hi);
  return sizeof<T>() == 1 ? publishLanePair<u16>(low, high) : publishLanePair<u32>(low, high);
}

@inline export function sumUnsignedBytes(lo: u64, hi: u64): u32 {
  const alternating: u64 = 0x00ff00ff00ff00ff;
  const pairs = (lo & alternating) + ((lo >> 8) & alternating) +
    (hi & alternating) + ((hi >> 8) & alternating);
  // Each 16-bit field holds four bytes. Even the total fits in one field.
  return u32((pairs * 0x0001000100010001) >> 48);
}

@inline export function sumUnsignedHalfwords(lo: u64, hi: u64): u32 {
  const alternating: u64 = 0x0000ffff0000ffff;
  const pairs = (lo & alternating) + ((lo >> 16) & alternating) +
    (hi & alternating) + ((hi >> 16) & alternating);
  return u32((pairs * 0x0000000100000001) >> 32);
}

@inline function spreadBytePair(word: u64): u64 {
  return (word & 255) | ((word << 10) & 0x03fc0000);
}

@inline function dotBytePairs(a: u64, b: u64, c: u64, d: u64): u64 {
  const products = spreadBytePair(a) * spreadBytePair(c) + spreadBytePair(b) * spreadBytePair(d);
  // The diagonal products are 36 bits apart. Two products put at
  // most 4 * 255^2 in the middle field, below 2^18.
  return (products & 0x1ffff) + (products >> 36);
}

/** Dot corresponding unsigned byte pairs and sum the two halves. */
@inline export function pairedByteProducts(aLo: u64, aHi: u64, bLo: u64, bHi: u64): u64 {
  return publishLanePair<u32>(
    dotBytePairs(aLo, aHi, bLo, bHi) |
      (dotBytePairs(aLo >> 16, aHi >> 16, bLo >> 16, bHi >> 16) << 32),
    dotBytePairs(aLo >> 32, aHi >> 32, bLo >> 32, bHi >> 32) |
      (dotBytePairs(aLo >> 48, aHi >> 48, bLo >> 48, bHi >> 48) << 32),
  );
}

@inline function sumFourBytes(word: u32): u32 {
  const pairs = (word & 0x00ff00ff) + ((word >> 8) & 0x00ff00ff);
  return (pairs + (pairs >> 16)) & 0xffff;
}

@inline function reverseSpreadBytePair(word: u32): u64 {
  return u64((word >> 8) & 255) | (u64(word & 255) << 18);
}

@inline function dotByteLane(wordA: u32, wordB: u32, signedA: bool, signedB: bool): i32 {
  return (signedA ? i32(i8(wordA)) : i32(u8(wordA))) *
    (signedB ? i32(i8(wordB)) : i32(u8(wordB)));
}

@inline function adjacentByteDot(
  a: u32, b: u32, signedA: bool, signedB: bool, scalar: bool, center: bool,
): u32 {
  if (scalar) {
    return u32(dotByteLane(a, b, signedA, signedB) +
      dotByteLane(a >> 8, b >> 8, signedA, signedB) +
      dotByteLane(a >> 16, b >> 16, signedA, signedB) +
      dotByteLane(a >> 24, b >> 24, signedA, signedB));
  }
  const x = signedA ? a ^ 0x80808080 : a;
  const y = signedB ? b ^ 0x80808080 : b;
  // Reversing the two byte pairs puts all four wanted products
  // in the middle of the packed multiplication.
  let sum = center ? u32((
    spreadBytePair(x) * reverseSpreadBytePair(y) +
    spreadBytePair(x >> 16) * reverseSpreadBytePair(y >> 16)
  ) >> 18) & 0x3ffff : u32(dotBytePairs(x, x >> 16, y, y >> 16));
  if (signedA) sum -= sumFourBytes(y) << 7;
  if (signedB) sum -= sumFourBytes(x) << 7;
  if (signedA && signedB) sum += 65536;
  return sum;
}

/** Four adjacent byte products per accumulator lane in private memory. */
@inline export function storeByteDotWords(
  dst: usize, a: usize, b: usize, acc: usize, signedA: bool, signedB: bool, scalar: bool, center: bool,
): void {
  const al = load<u64>(a), ah = load<u64>(a, 8);
  const bl = load<u64>(b), bh = load<u64>(b, 8);
  const cl = load<u64>(acc), ch = load<u64>(acc, 8);
  const lo0 = adjacentByteDot(u32(al), u32(bl), signedA, signedB, scalar, center) + u32(cl);
  const lo1 = adjacentByteDot(u32(al >> 32), u32(bl >> 32), signedA, signedB, scalar, center) + u32(cl >> 32);
  const hi0 = adjacentByteDot(u32(ah), u32(bh), signedA, signedB, scalar, center) + u32(ch);
  const hi1 = adjacentByteDot(u32(ah >> 32), u32(bh >> 32), signedA, signedB, scalar, center) + u32(ch >> 32);
  v128_swar.store(dst, u64(lo0) | (u64(lo1) << 32), u64(hi0) | (u64(hi1) << 32));
}

@inline function popcountWords(value: u64): u64 {
  return u64(popcnt(u32(value))) | (u64(popcnt(u32(value >> 32))) << 32);
}

@inline function rememberPairwisePopcounts(hi: u64): void {
  // Keep the values published by both intermediate operations available to
  // explicit scratch readers. Dead scratch writes and their inputs can fold.
  const bytes = i8x8.popcnt(hi);
  remember_i8x16_high(bytes);
  remember_i16x8_high((bytes + (bytes >> 8)) & 0x00ff00ff00ff00ff);
}

@inline export function pairwisePopcount32(lo: u64, hi: u64): u64 {
  rememberPairwisePopcounts(hi);
  return publishLanePair<u32>(popcountWords(lo), popcountWords(hi));
}

@inline export function pairwisePopcount64(lo: u64, hi: u64): u64 {
  rememberPairwisePopcounts(hi);
  const words = popcountWords(hi);
  remember_i32x4_high(words);
  i64x2_swar(0, i64(words + (words >> 32)));
  return v128_swar(popcnt(lo), popcnt(hi));
}

@inline function narrowedWord32<Unsigned>(value: u64): u32 {
  const top: u64 = 0x8000000080000000;
  const halfwords: u64 = 0x0000ffff0000ffff;
  const signs = (value & top) >> 31;
  let lanes: u64;
  if (isBoolean<Unsigned>()) {
    const overflow = (((value | top) - 0x0001000000010000) & top) >> 31;
    lanes = (value | (overflow * 0xffff)) & ~(signs * 0xffff);
  } else {
    // Reflect negative lanes about -0.5. A single unsigned threshold
    // detects every lane outside the signed halfword range.
    const magnitude = value ^ (signs * 0xffffffff);
    const overflow = (((magnitude | top) - 0x0000800000008000) & top) >> 31;
    const limit = 0x00007fff00007fff + signs;
    lanes = value ^ ((value ^ limit) & (overflow * 0xffff));
  }
  return gatherWord16(lanes & halfwords);
}

@inline function gatherWord16(word: u64): u32 {
  return u32(word | (word >> 16));
}

@inline export function narrowPacked32<Unsigned>(aLo: u64, aHi: u64, bLo: u64, bHi: u64): u64 {
  const lo = u64(narrowedWord32<Unsigned>(aLo)) | (u64(narrowedWord32<Unsigned>(aHi)) << 32);
  const hi = u64(narrowedWord32<Unsigned>(bLo)) | (u64(narrowedWord32<Unsigned>(bHi)) << 32);
  return publishLanePair<u16>(lo, hi);
}

@inline export function gatherNarrow32(aLo: u64, aHi: u64, bLo: u64, bHi: u64): u64 {
  const mask: u64 = 0x0000ffff0000ffff;
  const lo = u64(gatherWord16(aLo & mask)) | (u64(gatherWord16(aHi & mask)) << 32);
  const hi = u64(gatherWord16(bLo & mask)) | (u64(gatherWord16(bHi & mask)) << 32);
  return publishLanePair<u16>(lo, hi);
}

@inline export function rememberNarrowShift(word: u64, shift: i32): void {
  const hi = u64(u32(i32(u32(word)) >> shift)) | (u64(u32(i32(u32(word >> 32)) >> shift)) << 32);
  remember_i32x4_high(hi);
  remember(hi);
}

@inline export function gatherShiftedNarrow32(aLo: u64, aHi: u64, bLo: u64, bHi: u64, aShift: i32, bShift: i32): u64 {
  // With shifts up to 16, the low 16 result bits are entirely inside
  // the original lane. Neither adjacent lanes nor sign extension can affect them.
  return gatherNarrow32(aLo >> aShift, aHi >> aShift, bLo >> bShift, bHi >> bShift);
}

@inline function expandLaneFlags<T>(flags: u64): u64 {
  return flags | (flags - (flags >> (sizeof<T>() * 8 - 1)));
}

@inline function saturatingGainWord<T, Quad>(value: u64): u64 {
  const top = laneTop<T>();
  const shift = isBoolean<Quad>() ? 2 : 1;
  const carryBits = isBoolean<Quad>() ? top | (top >> 1) : top;
  const wrapped = (value & ~carryBits) << shift;
  const doubled = value << 1;
  if (!isSigned<T>()) {
    const overflow = (isBoolean<Quad>() ? value | doubled : value) & top;
    return wrapped | expandLaneFlags<T>(overflow);
  }
  // A signed gain fits exactly when the discarded bits agree with the
  // result's sign bit. Otherwise it saturates according to the input sign.
  const signChanges = doubled ^ value;
  const overflow = (isBoolean<Quad>() ? signChanges | (signChanges << 1) : signChanges) & top;
  const limit = ~top ^ expandLaneFlags<T>(value & top);
  return wrapped ^ ((wrapped ^ limit) & expandLaneFlags<T>(overflow));
}

@inline export function saturatingGain<T, Quad>(lo: u64, hi: u64): u64 {
  return publishLanePair<T>(saturatingGainWord<T, Quad>(lo), saturatingGainWord<T, Quad>(hi));
}

@inline export function absoluteWord<T>(value: u64): u64 {
  const negative = value & laneTop<T>();
  // Complementing a negative lane clears its sign. The increment cannot
  // leave that lane, including when its input was the minimum signed value.
  return (value ^ expandLaneFlags<T>(negative)) + (negative >> (sizeof<T>() * 8 - 1));
}

@inline export function absolute<T>(lo: u64, hi: u64): u64 {
  return publishLanePair<T>(absoluteWord<T>(lo), absoluteWord<T>(hi));
}

@inline function lessLaneFlags(a: u64, b: u64, top: u64, difference: u64): u64 {
  const different = a ^ b;
  return ((different & b) | (~different & ~difference)) & top;
}

@inline function repairedLessWord<T, CheckLeft, Truth, Invert>(a: u64, b: u64): u64 {
  const top = laneTop<T>();
  const lowLess = ~((a | top) - (b & ~top));
  // With the checked operand's high bit clear, its position in the
  // narrow order is known. Only the other high bit and low-bit borrow matter.
  const less = isBoolean<CheckLeft>()
    ? (isSigned<T>() ? ~b & lowLess : b | lowLess)
    : (isSigned<T>() ? a | lowLess : ~a & lowLess);
  const checked = isBoolean<CheckLeft>() ? a : b;
  const repaired = isBoolean<Truth>() ? less | checked : less & ~checked;
  return expandLaneFlags<T>((isBoolean<Invert>() ? ~repaired : repaired) & top);
}

@inline export function repairedLess<T, CheckLeft, Truth, Invert>(
  aLo: u64, aHi: u64, bLo: u64, bHi: u64,
): u64 {
  return publishLanePair<T>(
    repairedLessWord<T, CheckLeft, Truth, Invert>(aLo, bLo),
    repairedLessWord<T, CheckLeft, Truth, Invert>(aHi, bHi),
  );
}

@inline export function saturatingSubtractWord<T, Signed = void>(a: u64, b: u64): u64 {
  const top = laneTop<T>();
  const difference = (a | top) - (b & ~top);
  // The guard bit in difference is set when the low bits need no borrow.
  // A set lhs top bit and clear rhs top bit also suffice to keep the
  // low bits. The result's top bit needs both conditions.
  // Signed ordering reverses both top input bits. The guarded low
  // difference and the width of the positive result stay the same.
  const left = isBoolean<Signed>() ? ~a : a;
  const notRight = isBoolean<Signed>() ? b : ~b;
  const highInput = left & notRight;
  const keep = (highInput | ((left | notRight) & difference)) & top;
  const high = highInput & difference & top;
  return (difference & (keep - (keep >> (sizeof<T>() * 8 - 1)))) | high;
}

@inline export function saturatingSubtractUnsigned<T>(
  aLo: u64, aHi: u64, bLo: u64, bHi: u64,
): u64 {
  return publishLanePair<T>(saturatingSubtractWord<T>(aLo, bLo), saturatingSubtractWord<T>(aHi, bHi));
}

@inline function absoluteDifferenceWord<T>(a: u64, b: u64): u64 {
  const top = laneTop<T>();
  const different = a ^ b;
  const left = isSigned<T>() ? a ^ top : a;
  const right = isSigned<T>() ? b ^ top : b;
  const difference = left - right;
  // Unlike a guarded subtract, this allows a borrow to enter each lane.
  // The output borrow is set when the lane's true difference minus its
  // incoming borrow is negative.
  const borrow = ((different & right) | (~different & difference)) & top;
  const incoming = borrow << 1;
  const outgoing = borrow >> (sizeof<T>() * 8 - 1);
  // Complement negative lanes. They need a final increment when there
  // was no incoming borrow. Other lanes need it when there was one.
  // The corrected magnitude fits in the lane, so this add cannot carry.
  return (difference ^ (incoming - outgoing)) + (incoming ^ outgoing);
}

@inline export function absoluteDifference<T>(aLo: u64, aHi: u64, bLo: u64, bHi: u64): u64 {
  return publishLanePair<T>(absoluteDifferenceWord<T>(aLo, bLo), absoluteDifferenceWord<T>(aHi, bHi));
}

@inline export function laneExtremum<T, Max>(a: u64, b: u64): u64 {
  const top = laneTop<T>();
  const lowDifference = (a | top) - (b & ~top);
  const less = isSigned<T>() ? ((a ^ b) & a | (~(a ^ b) & ~lowDifference)) & top :
    lessLaneFlags(a, b, top, lowDifference);
  return (isBoolean<Max>() ? a : b) ^ ((a ^ b) & expandLaneFlags<T>(less));
}

@inline export function laneExtrema<T, Max>(aLo: u64, aHi: u64, bLo: u64, bHi: u64): u64 {
  return publishLanePair<T>(laneExtremum<T, Max>(aLo, bLo), laneExtremum<T, Max>(aHi, bHi));
}

/** XOR this delta into a for the maximum, or b for the minimum. */
@inline export function borrowExtremumDelta<T, ShiftMask>(a: u64, b: u64): u64 {
  const different = a ^ b;
  const difference = a - b;
  // A borrow entering a lane can change its ordering flag only on a
  // tie. The final selection already masks out ties through different.
  const less = ((different & (isSigned<T>() ? a : b)) | (~different & difference)) & laneTop<T>();
  const shift = sizeof<T>() * 8 - 1;
  const low = less >> shift;
  const mask = isBoolean<ShiftMask>() ? (less << 1) - low : low * ((u64(2) << shift) - 1);
  return different & mask;
}

@inline export function borrowExtremum<T, Max, ShiftMask>(a: u64, b: u64): u64 {
  return (isBoolean<Max>() ? a : b) ^ borrowExtremumDelta<T, ShiftMask>(a, b);
}

@inline export function borrowExtrema<T, Max, ShiftMask>(aLo: u64, aHi: u64, bLo: u64, bHi: u64): u64 {
  return publishLanePair<T>(borrowExtremum<T, Max, ShiftMask>(aLo, bLo), borrowExtremum<T, Max, ShiftMask>(aHi, bHi));
}

/** Inputs share the top bit of every lane. An incoming borrow only
 * affects a tie; the remaining differences fit the signed lane range. */
@inline export function halfRangeExtremum<T, Max>(a: u64, b: u64): u64 {
  const less = (a - b) & laneTop<T>();
  const mask = (less << 1) - (less >> (sizeof<T>() * 8 - 1));
  return (isBoolean<Max>() ? a : b) ^ ((a ^ b) & mask);
}

@inline export function adjacentLanePairs<T, Max>(word: u64): u64 {
  const shift = sizeof<T>() * 8;
  const even: u64 = sizeof<T>() == 1 ? 0x00ff00ff00ff00ff :
    sizeof<T>() == 2 ? 0x0000ffff0000ffff : 0x00000000ffffffff;
  const sign: u64 = isSigned<T>() ? laneTop<T>() : 0;
  const centered = word ^ sign;
  const odd = (centered >> shift) & even;
  const guard = (even << 1) & ~even;
  // Each guard keeps the subtraction within a pair. Keep the difference
  // only where the even lane is at least as large as the odd lane.
  const difference = (centered | guard) - odd;
  const ge = difference & guard;
  const nonnegative = difference & (ge - (ge >> shift));
  // Neither applying nor undoing a nonnegative difference can carry into
  // another pair: the result is one of the two original centered lanes.
  const result = isBoolean<Max>() ? odd + nonnegative : (centered - nonnegative) & even;
  return result ^ (sign & even);
}

@inline function unsignedGreaterFlags(x: u64, bound: u64, top: u64): u64 {
  // Add the distance from the bound to the low-bit ceiling. The guard bit
  // carries exactly where the low bits exceed the bound's low bits.
  const sum = (x & ~top) + (~bound & ~top);
  return ((bound & top) == 0 ? (x | sum) : (x & sum)) & top;
}

@inline export function greaterByteFlags<LowBound>(value: u64, bias: u64): u64 {
  const top: u64 = 0x8080808080808080;
  const sum = (value & ~top) + bias;
  return (isBoolean<LowBound>() ? value | sum : value & sum) & top;
}

@inline function uniformGreaterFlags<T, Reverse>(x: u64, bound: u64): u64 {
  const top = laneTop<T>();
  if (isSigned<T>()) { x ^= top; bound ^= top; }
  if (isBoolean<Reverse>()) { x = ~x; bound = ~bound; }
  return unsignedGreaterFlags(x, bound, top);
}

@inline function meterFlags<T, Equal, Absolute>(word: u64, bound: u64): u64 {
  if (sizeof<T>() == 2 && isBoolean<Absolute>() && !isBoolean<Equal>() && bound == 0x7ffe7ffe7ffe7ffe) {
    // Positive full-scale samples have all low bits set. Negative
    // full-scale samples have only the sign and optional low bit set.
    const top: u64 = 0x8000800080008000;
    const negative = ~((word & 0x7ffe7ffe7ffe7ffe) + ~top);
    const positive = ~((~word & ~top) + ~top);
    return ((negative & word) | (positive & ~word)) & top;
  }
  const value = isBoolean<Absolute>()
    ? sizeof<T>() == 1 ? absoluteWord<i8>(word) : absoluteWord<i16>(word)
    : word;
  return isBoolean<Equal>() ? equalLaneFlags<T, i32>(value, bound) : uniformGreaterFlags<T, i32>(value, bound);
}

@inline export function countUniformWord<T, Equal, Absolute>(word: u64, bound: u64): u32 {
  return u32(popcnt<u64>(meterFlags<T, Equal, Absolute>(word, bound)));
}

@inline export function meterPair<T, Equal, Absolute>(lo: u64, hi: u64, bound: u64): u64 {
  const shift = sizeof<T>() == 1 ? 7 : 15;
  return (meterFlags<T, Equal, Absolute>(lo, bound) >> shift) +
    (meterFlags<T, Equal, Absolute>(hi, bound) >> shift);
}

@inline export function sumMeter<T, Batch>(counts: u64): u32 {
  if (sizeof<T>() == 1) {
    if (!isBoolean<Batch>()) return u32((counts * 0x0101010101010101) >> 56);
    // A batch can have more than 255 hits. Widen the bytes before summing.
    const lowBytes: u64 = 0x00ff00ff00ff00ff;
    counts = (counts & lowBytes) + ((counts >> 8) & lowBytes);
  }
  return u32((counts * 0x0001000100010001) >> 48);
}

@inline export function greaterThanUniformWord<T, Reverse, Invert>(x: u64, bound: u64): u64 {
  const result = expandLaneFlags<T>(uniformGreaterFlags<T, Reverse>(x, bound));
  return isBoolean<Invert>() ? ~result : result;
}

@inline export function uniformExtremumWord<T, Max>(x: u64, bound: u64): u64 {
  const mask = greaterThanUniformWord<T, i32, i32>(x, bound);
  return (isBoolean<Max>() ? bound : x) ^ ((x ^ bound) & mask);
}

@inline export function uniformExtrema<T, Max>(xLo: u64, xHi: u64, bound: u64): u64 {
  return publishLanePair<T>(uniformExtremumWord<T, Max>(xLo, bound), uniformExtremumWord<T, Max>(xHi, bound));
}

@inline export function uniformClampWord<T>(x: u64, lower: u64, upper: u64): u64 {
  const top = laneTop<T>();
  const bias = isSigned<T>() ? top : 0;
  const biased = x ^ bias;
  const difference = (x | top) - (lower & ~top);
  const underflow = ~(((lower ^ bias) & top) == 0 ? biased | difference : biased & difference) & top;
  const below = expandLaneFlags<T>(underflow);
  const above = expandLaneFlags<T>(unsignedGreaterFlags(biased, upper ^ bias, top));
  // Ordered bounds make the correction masks disjoint.
  return x ^ (((x ^ lower) & below) | ((x ^ upper) & above));
}

@inline export function uniformClamp<T>(lo: u64, hi: u64, lower: u64, upper: u64): u64 {
  return publishLanePair<T>(uniformClampWord<T>(lo, lower, upper), uniformClampWord<T>(hi, lower, upper));
}

/** Each lane has its own ordered bounds. Their high bits may differ. */
@inline export function laneClampWord<T>(x: u64, lower: u64, upper: u64): u64 {
  const top = laneTop<T>();
  const bias = isSigned<T>() ? top : 0;
  const centered = x ^ bias;
  const lowTop = (lower ^ bias) & top;
  const highTop = (upper ^ bias) & top;
  const difference = (x | top) - (lower & ~top);
  const sum = (x & ~top) + (~upper & ~top);
  // When the bound's high bit is zero, either the input high bit or
  // the carry suffices. When it is one, both must be present.
  const atLeast = (((centered ^ lowTop) | (difference ^ lowTop)) ^ lowTop) & top;
  const above = (((centered ^ highTop) | (sum ^ highTop)) ^ highTop) & top;
  const low = expandLaneFlags<T>(atLeast ^ top);
  const high = expandLaneFlags<T>(above);
  return x ^ (((x ^ lower) & low) | ((x ^ upper) & high));
}

@inline export function uniformThreshold<T, Reverse, Invert>(
  xLo: u64, xHi: u64, boundLo: u64, boundHi: u64,
): u64 {
  return publishLanePair<T>(
    greaterThanUniformWord<T, Reverse, Invert>(xLo, boundLo),
    greaterThanUniformWord<T, Reverse, Invert>(xHi, boundHi),
  );
}

@inline function biasRangeWord(word: u64, bias: u64, top: u64): u64 {
  // Bias each lane into an unsigned range starting at zero. Keeping each
  // operand's top bit out of the sum prevents carry into the next lane.
  return ((word & ~top) + (bias & ~top)) ^ ((word ^ bias) & top);
}

@inline export function wrappingBiasWord<T>(word: u64, bias: u64): u64 {
  return biasRangeWord(word, bias, laneTop<T>());
}

@inline function publishRangeHigh<T, LastLower>(hi: u64, combined: u64, lastLimit: u64): void {
  // Preserve both observable fallback scratch words. The lane namespace
  // retains the last comparison and v128 retains the combined predicate.
  const last = greaterThanUniformWord<T, LastLower, bool>(hi, lastLimit);
  if (sizeof<T>() == 1) remember_i8x16_high(last);
  else if (sizeof<T>() == 2) remember_i16x8_high(last);
  else remember_i32x4_high(last);
  remember(expandLaneFlags<T>(combined));
}

@inline function zeroLaneFlags(value: u64, top: u64): u64 {
  return ~(((value & ~top) + ~top) | value) & top;
}

@inline export function equalLaneFlags<T, Invert>(a: u64, b: u64): u64 {
  const top = laneTop<T>();
  const equal = zeroLaneFlags(a ^ b, top);
  return isBoolean<Invert>() ? equal ^ top : equal;
}

@inline function laneSetFlags<T, Negative>(
  word: u64, bias: u64, fixed: u64, expected: u64, extra: u64, hasExtra: bool,
): u64 {
  const top = laneTop<T>();
  const biased = bias == 0 ? word : biasRangeWord(word, bias, top);
  const matches = zeroLaneFlags((biased & fixed) ^ expected, top);
  const flags = hasExtra ? matches | zeroLaneFlags(word ^ extra, top) : matches;
  return isBoolean<Negative>() ? flags ^ top : flags;
}

@inline export function laneSetMask<T, Negative, Count>(
  lo: u64, hi: u64, bias: u64, fixed: u64, expected: u64, extra: u64, hasExtra: bool, last: u64,
): i32 {
  const lowFlags = laneSetFlags<T, Negative>(lo, bias, fixed, expected, extra, hasExtra);
  const highFlags = laneSetFlags<T, Negative>(hi, bias, fixed, expected, extra, hasExtra);
  // The generic lane fallback implements inequality as equality followed
  // by a vector NOT, so its lane scratch keeps the equality mask in both cases.
  const lastHigh = expandLaneFlags<T>(equalLaneFlags<T, i32>(hi, last));
  if (sizeof<T>() == 2) remember_i16x8_high(lastHigh);
  else remember_i32x4_high(lastHigh);
  remember(expandLaneFlags<T>(highFlags));
  if (isBoolean<Count>()) return i32(popcnt<u64>(lowFlags | (highFlags >> 1)));
  return v128_swar.bitmask<T>(lowFlags, highFlags);
}

@inline export function lessLaneFlagsForCounter<T, Invert>(a: u64, b: u64): u64 {
  const top = laneTop<T>();
  const different = a ^ b;
  const difference = (a | top) - (b & ~top);
  const less = ((different & (isSigned<T>() ? a : b)) | (~different & ~difference)) & top;
  return isBoolean<Invert>() ? less ^ top : less;
}

@inline export function orderedLaneMaskWord<T, Invert>(a: u64, b: u64): u64 {
  return expandLaneFlags<T>(lessLaneFlagsForCounter<T, Invert>(a, b));
}

@inline export function equalLaneMaskWord<T, Invert>(a: u64, b: u64): u64 {
  return expandLaneFlags<T>(equalLaneFlags<T, Invert>(a, b));
}

@inline function sumThresholdFlags<T, Subtract, Invert>(a: u64, b: u64, bias: u64): u64 {
  const bits = sizeof<T>() * 8;
  const cell = (u64(1) << bits) - 1;
  const repeat = sizeof<T>() == 1 ? u64(0x0001000100010001) : u64(0x0000000100000001);
  const lanes = repeat * cell;
  const guard = repeat << (2 * bits - 1);
  const top = laneTop<T>();
  const right = isBoolean<Subtract>() ? b : ~b;

  // Around the carry boundary, one ordered compare is sufficient. Signed
  // comparisons apply the same sign bias to both operands, including ~b.
  if (bias == guard - repeat * (cell + 1)) return lessLaneFlagsForCounter<T, Invert>(right, a);
  if (bias == guard - repeat * cell) {
    const less = lessLaneFlagsForCounter<T, i32>(a, right);
    return isBoolean<Invert>() ? less : less ^ top;
  }
  if (!isSigned<T>() && !isBoolean<Subtract>() && bias == guard - repeat) {
    const zeros = zeroLaneFlags(a | b, top);
    return isBoolean<Invert>() ? zeros : zeros ^ top;
  }

  // Alternating lanes have a full extra lane of headroom. Adding the
  // biased sums can set the guard but cannot carry into the next cell.
  const x = isSigned<T>() ? a ^ top : a;
  const y = isSigned<T>() ? ~right ^ top : ~right;
  const even = (x & lanes) + (y & lanes) + bias;
  const odd = ((x >> bits) & lanes) + ((y >> bits) & lanes) + bias;
  const flags = ((even & guard) >> bits) | (odd & guard);
  return isBoolean<Invert>() ? flags ^ top : flags;
}

@inline export function sumThresholdMask<T, Subtract, Invert, Count>(
  aLo: u64, aHi: u64, bLo: u64, bHi: u64, bias: u64,
): i32 {
  const lo = sumThresholdFlags<T, Subtract, Invert>(aLo, bLo, bias);
  const hi = sumThresholdFlags<T, Subtract, Invert>(aHi, bHi, bias);
  if (isBoolean<Count>()) return i32(popcnt<u64>(lo | (hi >> 1)));
  return v128_swar.bitmask<T>(lo, hi);
}

@inline export function uniformPredicateFlags<T, Reverse, Invert>(x: u64, bound: u64): u64 {
  const flags = uniformGreaterFlags<T, Reverse>(x, bound);
  return isBoolean<Invert>() ? flags ^ laneTop<T>() : flags;
}

@inline function applyLaneFlags<T, Increment, Bounded>(value: u64, flags: u64): u64 {
  const top = laneTop<T>();
  const ones = flags >> (sizeof<T>() * 8 - 1);
  if (isBoolean<Bounded>() && isBoolean<Increment>()) return value + ones;
  // Adding to a cleared top bit or subtracting from a set one keeps
  // each carry or borrow within its lane. Restore the original top bit.
  return isBoolean<Increment>() ? ((value & ~top) + ones) ^ (value & top)
    : ((value | top) - ones) ^ (~value & top);
}

@inline export function accumulateLaneFlags<T, Increment, Bounded = i32>(lo: u64, hi: u64, flagsLo: u64, flagsHi: u64): u64 {
  return publishLanePair<T>(applyLaneFlags<T, Increment, Bounded>(lo, flagsLo), applyLaneFlags<T, Increment, Bounded>(hi, flagsHi));
}

@inline function q15Word(input: u64, gain: i32): u64 {
  const top: u64 = 0x8000800080008000;
  if (gain == -32768) {
    // Negation is exact except for the minimum sample, which saturates.
    const negated = (top - (input & ~top)) ^ (~input & top);
    return negated - ((zeroLaneFlags(input & ~top, top) & input) >> 15);
  }
  const mask: u64 = 0x0000ffff0000ffff;
  const magnitude = u64(gain < 0 ? -gain : gain);
  const recentered = input ^ (gain < 0 ? ~top : top);
  // For negative gain, the recentered sample is 32767 - x. Add one
  // magnitude to the rounding bias so both cases can subtract gain
  // magnitudes after the shift. The unsigned products fit in 32 bits.
  const rounding = (16384 + (gain < 0 ? magnitude : 0)) * 0x0000000100000001;
  const even = ((((recentered & mask) * magnitude) + rounding) >> 15) & mask;
  const odd = (((((recentered >> 16) & mask) * magnitude) + rounding) >> 15) & mask;
  return unbiasPackedDot<u16>(even | (odd << 16), magnitude * 0x0001000100010001);
}

@inline export function q15Broadcast(lo: u64, hi: u64, gain: i32): u64 {
  return publishLanePair<u16>(q15Word(lo, gain), q15Word(hi, gain));
}

@inline function q15AlternatingWord(input: u64, even: i32, odd: i32): u64 {
  const mask: u64 = 0x0000ffff0000ffff;
  const top: u64 = 0x8000800080008000;
  const evenGain = u64(even < 0 ? -even : even);
  const oddGain = u64(odd < 0 ? -odd : odd);
  const evenSign: u64 = even < 0 ? 0x7fff : 0x8000;
  const oddSign: u64 = odd < 0 ? 0x7fff : 0x8000;
  const recentered = input ^ ((evenSign | (oddSign << 16)) * 0x0000000100000001);
  const evenRound = (16384 + (even < 0 ? evenGain : 0)) * 0x0000000100000001;
  const oddRound = (16384 + (odd < 0 ? oddGain : 0)) * 0x0000000100000001;
  const a = ((((recentered & mask) * evenGain) + evenRound) >> 15) & mask;
  const b = (((((recentered >> 16) & mask) * oddGain) + oddRound) >> 15) & mask;
  const bias = (evenGain | (oddGain << 16)) * 0x0000000100000001;
  const product = unbiasPackedDot<u16>(a | (b << 16), bias);
  if (even != -32768 && odd != -32768) return product;
  // Only a minimum input scaled by a minimum gain reaches +32768.
  const saturating = (even == -32768 ? top & mask : 0) | (odd == -32768 ? top & ~mask : 0);
  return product - ((zeroLaneFlags(input & ~top, top) & input & saturating) >> 15);
}

@inline export function q15Alternating(lo: u64, hi: u64, even: i32, odd: i32): u64 {
  return publishLanePair<u16>(q15AlternatingWord(lo, even, odd), q15AlternatingWord(hi, even, odd));
}

@inline export function rangeAll<T, LastLower>(
  lo: u64, hi: u64, bias: u64, outsideMask: u64, lastLimit: u64, complement: bool = false,
): bool {
  const top = laneTop<T>();
  const loOutside = biasRangeWord(lo, bias, top) & outsideMask;
  const hiOutside = biasRangeWord(hi, bias, top) & outsideMask;
  const hiInside = zeroLaneFlags(hiOutside, top);
  if (complement) {
    publishRangeHigh<T, LastLower>(hi, hiInside ^ top, lastLimit);
    return (zeroLaneFlags(loOutside, top) | hiInside) == 0;
  }
  publishRangeHigh<T, LastLower>(hi, hiInside, lastLimit);
  return (loOutside | hiOutside) == 0;
}

@inline function rangeFlags<PowerOfTwo>(value: u64, limit: u64, top: u64): u64 {
  if (isBoolean<PowerOfTwo>()) return zeroLaneFlags(value & limit, top);
  return top ^ unsignedGreaterFlags(value, limit, top);
}

@inline export function rangeOrLaneMask<T, PowerOfTwo, Count>(
  lo: u64, hi: u64, bias: u64, limit: u64, member: u64,
): i32 {
  const top = laneTop<T>();
  const loRange = rangeFlags<PowerOfTwo>(bias == 0 ? lo : biasRangeWord(lo, bias, top), limit, top);
  const hiRange = rangeFlags<PowerOfTwo>(bias == 0 ? hi : biasRangeWord(hi, bias, top), limit, top);
  const loFlags = loRange | zeroLaneFlags(lo ^ member, top);
  const hiFlags = hiRange | zeroLaneFlags(hi ^ member, top);
  if (isBoolean<Count>()) return i32(popcnt<u64>(loFlags | (hiFlags >> 1)));
  return v128_swar.bitmask<T>(loFlags, hiFlags);
}

@inline export function rangeMask<T, LastLower, PowerOfTwo, Count = void>(
  lo: u64, hi: u64, bias: u64, limit: u64, lastLimit: u64, complement: bool = false,
): i32 {
  const top = laneTop<T>();
  const flip = complement ? top : 0;
  const loFlags = rangeFlags<PowerOfTwo>(biasRangeWord(lo, bias, top), limit, top) ^ flip;
  const hiFlags = rangeFlags<PowerOfTwo>(biasRangeWord(hi, bias, top), limit, top) ^ flip;
  publishRangeHigh<T, LastLower>(hi, hiFlags, lastLimit);
  if (isBoolean<Count>()) return i32(popcnt<u64>(loFlags | (hiFlags >> 1)));
  return v128_swar.bitmask<T>(loFlags, hiFlags);
}

@inline export function boundedRangeAll<T, LastLower>(
  lo: u64, hi: u64, bias: u64, maxBiased: u64, lastLimit: u64, complement: bool = false,
): bool {
  const top = laneTop<T>();
  const loOutside = unsignedGreaterFlags(biasRangeWord(lo, bias, top), maxBiased, top);
  const hiOutside = unsignedGreaterFlags(biasRangeWord(hi, bias, top), maxBiased, top);
  if (complement) {
    publishRangeHigh<T, LastLower>(hi, hiOutside, lastLimit);
    return (loOutside & hiOutside) == top;
  }
  publishRangeHigh<T, LastLower>(hi, top ^ hiOutside, lastLimit);
  return (loOutside | hiOutside) == 0;
}

@inline export function saturatingAddWord<T>(a: u64, b: u64): u64 {
  const top: u64 = sizeof<T>() == 1 ? 0x8080808080808080 : 0x8000800080008000;
  const shift = sizeof<T>() * 8 - 1;
  const sum = (a & ~top) + (b & ~top);
  // A carry out of a lane's top bit needs two of its three inputs set.
  // The guarded sum supplies the carry into that bit from the lower bits.
  const inputs = a | b;
  const carry = ((a & b) | (inputs & sum)) & top;
  // The output's top bit is set whenever any of the three inputs is set.
  // With two or three inputs set the lane saturates, so only fill its low bits.
  return sum | (inputs & top) | (carry - (carry >> shift));
}

@inline export function saturatingAddUnsigned<T>(
  aLo: u64, aHi: u64, bLo: u64, bHi: u64,
): u64 {
  const lo = saturatingAddWord<T>(aLo, bLo);
  const hi = saturatingAddWord<T>(aHi, bHi);
  if (sizeof<T>() == 1) remember_i8x16_high(hi);
  else remember_i16x8_high(hi);
  return v128_swar(lo, hi);
}

@inline export function uniformSaturationWord<T, Subtract>(x: u64, bound: u64): u64 {
  const top = laneTop<T>();
  const shift = sizeof<T>() * 8 - 1;
  const lowBound = (bound & top) == 0;
  // The bound's top bit is the same in every lane. Selecting the carry or
  // borrow formula at compile time avoids a general two-input comparison.
  if (isBoolean<Subtract>()) {
    const difference = (x | top) - (bound & ~top);
    const below = ~(lowBound ? x | difference : x & difference) & top;
    // A difference reaches the high half only when x has a high bit,
    // the bound does not, and the low bits subtract without borrowing.
    const high = lowBound ? x & difference & top : 0;
    return (difference & ~top & ~(below - (below >> shift))) | high;
  }
  const sum = (x & ~top) + (bound & ~top);
  const above = (lowBound ? x & sum : x | sum) & top;
  const high = lowBound ? x & top : top;
  return sum | high | (above - (above >> shift));
}

@inline export function uniformSaturation<T, Subtract>(xLo: u64, xHi: u64, bound: u64): u64 {
  return publishLanePair<T>(
    uniformSaturationWord<T, Subtract>(xLo, bound),
    uniformSaturationWord<T, Subtract>(xHi, bound),
  );
}

@inline export function uniformSignedSaturation<T, Subtract>(xLo: u64, xHi: u64, magnitude: u64): u64 {
  const top = laneTop<T>();
  // Bias signed lanes into unsigned order. The caller normalizes the
  // constant's magnitude and direction before emitting the helper.
  return publishLanePair<T>(
    uniformSaturationWord<T, Subtract>(xLo ^ top, magnitude) ^ top,
    uniformSaturationWord<T, Subtract>(xHi ^ top, magnitude) ^ top,
  );
}

@inline export function clampSignedWord(
  wrapped: u64, sign: u64, overflow: u64, shift: i32,
): u64 {
  // Overflow always flips the wrapped sign. Only positive overflow fills
  // the remaining bits, producing the largest signed value in that lane.
  const positive = overflow & ~sign;
  const clearLow = overflow - (overflow >> shift);
  return ((wrapped ^ overflow) & ~clearLow) | (positive - (positive >> shift));
}

@inline export function saturatingSigned<T, Subtract, LikelyInRange, Store = void>(
  aLo: u64, aHi: u64, bLo: u64, bHi: u64, dst: usize = 0,
): u64 {
  const top: u64 = sizeof<T>() == 1 ? 0x8080808080808080 : 0x8000800080008000;
  const shift = <i32>sizeof<T>() * 8 - 1;
  const signsLo = aLo ^ bLo, signsHi = aHi ^ bHi;
  const rawLo = isBoolean<Subtract>()
    ? (aLo | top) - (bLo & ~top) : (aLo & ~top) + (bLo & ~top);
  const rawHi = isBoolean<Subtract>()
    ? (aHi | top) - (bHi & ~top) : (aHi & ~top) + (bHi & ~top);
  let lo = rawLo ^ ((isBoolean<Subtract>() ? ~signsLo : signsLo) & top);
  let hi = rawHi ^ ((isBoolean<Subtract>() ? ~signsHi : signsHi) & top);
  const overflowLo = (aLo ^ rawLo) & (isBoolean<Subtract>() ? signsLo : ~signsLo) & top;
  const overflowHi = (aHi ^ rawHi) & (isBoolean<Subtract>() ? signsHi : ~signsHi) & top;
  // Keep the common store on the fast path, with no result merge.
  if (isBoolean<Store>() && (overflowLo | overflowHi) == 0) {
    publishLanePair<T>(lo, hi);
    write(dst, lo, hi);
    return lo;
  }
  if (!isBoolean<LikelyInRange>() || (overflowLo | overflowHi) != 0) {
    lo = clampSignedWord(lo, aLo, overflowLo, shift);
    hi = clampSignedWord(hi, aHi, overflowHi, shift);
  }
  const result = publishLanePair<T>(lo, hi);
  if (isBoolean<Store>()) write(dst, lo, hi);
  return result;
}

@inline export function splitSignedSaturationWord<T, Subtract>(a: u64, b: u64): u64 {
  const top = laneTop<T>();
  const raw = isBoolean<Subtract>() ? (a | top) - (b & ~top) : (a & ~top) + (b & ~top);
  // The guard bit records low-bit carry (addition) or no borrow
  // (subtraction). Complementing the second sign makes the truth table
  // identical for both operations.
  const otherSign = isBoolean<Subtract>() ? ~b : b;
  return clampSplitSaturationWord<T>(raw, a & otherSign, a | otherSign);
}

@inline export function clampSplitSaturationWord<T>(raw: u64, both: u64, either: u64): u64 {
  const top = laneTop<T>();
  const shift = sizeof<T>() * 8 - 1;
  const positive = raw & ~either & top;
  const negative = both & ~raw & top;
  const setLow = positive - (positive >> shift);
  const clearLow = negative - (negative >> shift);
  // The saturated sign is set for two negative operands, or for mixed
  // signs with a clear guard bit. Only the low bits need clamp masks.
  const sign = (both | (either & ~raw)) & top;
  return ((raw | setLow) & ~(clearLow | top)) | sign;
}

@inline export function saturatingSignedSplit<T, Subtract>(aLo: u64, aHi: u64, bLo: u64, bHi: u64): u64 {
  return publishLanePair<T>(
    splitSignedSaturationWord<T, Subtract>(aLo, bLo),
    splitSignedSaturationWord<T, Subtract>(aHi, bHi),
  );
}


/** The guarded subtraction supplies a borrow in each byte's low seven bits.
 * Different top bits decide the comparison by themselves. */
@inline export function byteExtremum<Max>(a: u64, b: u64): u64 {
  const top: u64 = 0x8080808080808080;
  const delta = a ^ b;
  const lowDifference = (a | top) - (b & ~top);
  const less = ((delta & b) | (~delta & ~lowDifference)) & top;
  const mask = (less >> 7) * 0xff;
  return (isBoolean<Max>() ? a : b) ^ (delta & mask);
}

@inline export function byteExtrema<Max>(
  aLo: u64, aHi: u64, bLo: u64, bHi: u64,
): u64 {
  const lo = byteExtremum<Max>(aLo, bLo);
  const hi = byteExtremum<Max>(aHi, bHi);
  remember_i8x16_high(hi);
  return v128_swar(lo, hi);
}

export { V128Fallback as Vector } from "./value";

/** Rewrite-owned slots have no escaping readers. Read both halves before
 * updating the slot so a trapping load cannot partially replace its value. */
@inline export function reload(
  slot: V128Fallback | null,
  ptr: usize,
  offset: usize = 0,
  align: usize = 1,
): V128Fallback {
  const lo = v128_swar.load(ptr, offset, align);
  const hi = v128_swar.take_hi();
  // Keep this allocation check local. Passing a nullable slot to another
  // helper adds a GC root write at each load, even when that helper is inlined.
  if (slot === null) return new V128Fallback(lo, hi);
  store<u64>(changetype<usize>(slot), lo, offsetof<V128Fallback>("lo"));
  store<u64>(changetype<usize>(slot), hi, offsetof<V128Fallback>("hi"));
  return slot;
}

/** The transform only supplies a private slot, after computing both words. */
@inline export function reuseResult(slot: V128Fallback | null, lo: u64, hi: u64): V128Fallback {
  if (slot === null) return new V128Fallback(lo, hi);
  store<u64>(changetype<usize>(slot), lo, offsetof<V128Fallback>("lo"));
  store<u64>(changetype<usize>(slot), hi, offsetof<V128Fallback>("hi"));
  return slot;
}
