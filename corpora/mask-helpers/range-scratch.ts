import { i8x16_swar, i16x8_swar, i32x4_swar, v128_swar } from "../../assembly";

function negativeBytes(x: v128): bool {
  const lower = i8x16.ge_s(x, i8x16.splat(-100));
  const upper = i8x16.le_s(x, i8x16.splat(-69));
  return i8x16.all_true(v128.and(upper, lower));
}

function quietSamples(x: v128): bool {
  const upper = i16x8.le_s(x, i16x8.splat(511));
  const lower = i16x8.ge_s(x, i16x8.splat(-512));
  return i16x8.all_true(v128.and(lower, upper));
}

function positiveWords(x: v128): bool {
  return i32x4.all_true(v128.and(
    i32x4.ge_s(x, i32x4.splat(4096)),
    i32x4.le_s(x, i32x4.splat(8191)),
  ));
}

export function checkBytes(p: usize, out: usize): bool {
  const result = negativeBytes(v128.load(p));
  store<u64>(out, i8x16_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

export function checkSamples(p: usize, out: usize): bool {
  const result = quietSamples(v128.load(p));
  store<u64>(out, i16x8_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

export function checkWords(p: usize, out: usize): bool {
  const result = positiveWords(v128.load(p));
  store<u64>(out, i32x4_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

export function nativeBytes(p: usize): bool { return negativeBytes(v128.load(p)); }
export function nativeSamples(p: usize): bool { return quietSamples(v128.load(p)); }
export function nativeWords(p: usize): bool { return positiveWords(v128.load(p)); }
export function directSamples(p: usize): bool {
  const samples = v128.load(p);
  return i16x8.all_true(v128.and(
    i16x8.le_s(samples, i16x8.splat(511)),
    i16x8.ge_s(samples, i16x8.splat(-512)),
  ));
}

function unsignedBytes(x: v128): bool {
  const low = i8x16.ge_u(x, i8x16.splat(-96));
  const high = i8x16.le_u(x, i8x16.splat(-65));
  return i8x16.all_true(v128.and(low, high));
}

function unsignedSamples(x: v128): bool {
  const high = i16x8.le_u(x, i16x8.splat(-32257));
  const low = i16x8.ge_u(x, i16x8.splat(32256));
  return i16x8.all_true(v128.and(low, high));
}

function unsignedWords(x: v128): bool {
  return i32x4.all_true(v128.and(
    i32x4.ge_u(x, i32x4.splat(2147481600)),
    i32x4.le_u(x, i32x4.splat(-2147481601)),
  ));
}

export function checkUnsignedBytes(p: usize, out: usize): bool {
  const result = unsignedBytes(v128.load(p));
  store<u64>(out, i8x16_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

export function checkUnsignedSamples(p: usize, out: usize): bool {
  const result = unsignedSamples(v128.load(p));
  store<u64>(out, i16x8_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

export function checkUnsignedWords(p: usize, out: usize): bool {
  const result = unsignedWords(v128.load(p));
  store<u64>(out, i32x4_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

export function nativeUnsignedBytes(p: usize): bool { return unsignedBytes(v128.load(p)); }
export function nativeUnsignedSamples(p: usize): bool { return unsignedSamples(v128.load(p)); }
export function nativeUnsignedWords(p: usize): bool { return unsignedWords(v128.load(p)); }

function clippedSamples(x: v128): bool {
  const below = i16x8.le_s(x, i16x8.splat(-513));
  const above = i16x8.ge_s(x, i16x8.splat(512));
  return i16x8.all_true(v128.or(above, below));
}

export function nativeClippedSamples(p: usize): bool { return clippedSamples(v128.load(p)); }

export function checkClippedSamples(p: usize, out: usize): bool {
  const result = clippedSamples(v128.load(p));
  store<u64>(out, i16x8_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

function rejectedSamples(x: v128): bool {
  const above = i16x8.ge_u(x, i16x8.splat(-30535));
  const below = i16x8.le_u(x, i16x8.splat(30000));
  return i16x8.all_true(v128.or(above, below));
}

export function nativeUnsignedRejectedSamples(p: usize): bool {
  return rejectedSamples(v128.load(p));
}

export function checkUnsignedRejectedSamples(p: usize, out: usize): bool {
  const result = rejectedSamples(v128.load(p));
  store<u64>(out, i16x8_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

function rejectedSampleMask(x: v128): i32 {
  const above = v128.ge<u16>(x, v128.splat<u16>(35001));
  const below = v128.le<u16>(x, v128.splat<u16>(30000));
  return i16x8.bitmask(v128.or(above, below));
}

export function maskRejectedSamples(p: usize, out: usize): i32 {
  const result = rejectedSampleMask(v128.load(p));
  store<u64>(out, i16x8_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

export function countRejectedSamples(p: usize, out: usize): i32 {
  const result = popcnt(rejectedSampleMask(v128.load(p)));
  store<u64>(out, i16x8_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

function irregularBytes(x: v128): bool {
  const low = i8x16.lt_s(i8x16.splat(-111), x);
  const high = i8x16.gt_s(i8x16.splat(90), x);
  return i8x16.all_true(v128.and(low, high));
}

function irregularSamples(x: v128): bool {
  const high = i16x8.le_u(x, i16x8.splat(-30536));
  const low = i16x8.gt_u(x, i16x8.splat(30000));
  return i16x8.all_true(v128.and(low, high));
}

function irregularWords(x: v128): bool {
  return v128.all_true<u32>(v128.and(
    i32x4.gt_u(x, i32x4.splat(0x7ffff010)),
    i32x4.lt_u(x, i32x4.splat(-0x7fff8ffc)),
  ));
}

export function checkIrregularBytes(p: usize, out: usize): bool {
  const result = irregularBytes(v128.load(p));
  store<u64>(out, i8x16_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

export function checkUnsignedIrregularSamples(p: usize, out: usize): bool {
  const result = irregularSamples(v128.load(p));
  store<u64>(out, i16x8_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

export function checkUnsignedIrregularWords(p: usize, out: usize): bool {
  const result = irregularWords(v128.load(p));
  store<u64>(out, i32x4_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

export function nativeIrregularBytes(p: usize): bool { return irregularBytes(v128.load(p)); }
export function nativeIrregularSamples(p: usize): bool { return irregularSamples(v128.load(p)); }
export function nativeIrregularWords(p: usize): bool { return irregularWords(v128.load(p)); }

function irregularByteMask(x: v128): i32 {
  const low = i8x16.lt_s(i8x16.splat(-111), x);
  const high = i8x16.gt_s(i8x16.splat(90), x);
  return i8x16.bitmask(v128.and(high, low));
}

export function maskIrregularBytes(p: usize, out: usize): i32 {
  const result = irregularByteMask(v128.load(p));
  store<u64>(out, i8x16_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

export function maskIrregularSamples(p: usize, out: usize): i32 {
  const x = v128.load(p);
  const result = v128.bitmask<u16>(v128.and(
    i16x8.le_u(x, i16x8.splat(-30536)), i16x8.gt_u(x, i16x8.splat(30000)),
  ));
  store<u64>(out, i16x8_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

export function maskIrregularWords(p: usize, out: usize): i32 {
  const x = v128.load(p);
  const result = i32x4.bitmask(v128.and(
    i32x4.gt_u(x, i32x4.splat(0x7ffff010)), i32x4.lt_u(x, i32x4.splat(-0x7fff8ffc)),
  ));
  store<u64>(out, i32x4_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

export function maskUnsignedBytes(p: usize, out: usize): i32 {
  const x = v128.load(p);
  const result = i8x16.bitmask(v128.and(
    i8x16.ge_u(x, i8x16.splat(-96)), i8x16.le_u(x, i8x16.splat(-65)),
  ));
  store<u64>(out, i8x16_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

export function countIrregularBytes(p: usize, out: usize): i32 {
  const result = popcnt(irregularByteMask(v128.load(p)));
  store<u64>(out, i8x16_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}

export function countIrregularWords(p: usize, out: usize): u32 {
  const x = v128.load(p);
  const result = popcnt<u32>(v128.bitmask<u32>(v128.and(
    i32x4.gt_u(x, i32x4.splat(0x7ffff010)), i32x4.lt_u(x, i32x4.splat(-0x7fff8ffc)),
  )));
  store<u64>(out, i32x4_swar.take_hi());
  store<u64>(out, v128_swar.take_hi(), 8);
  return result;
}
