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
