import { minimum5 as nativeMin, maximum7 as nativeMax, signedMaximum7 as nativeSigned } from "./wide";
import { byteExtremum, laneExtremum, publishLanePair, write } from "../../assembly/v128/word-memory";

@inline function next(a: u64, b: u64, bits: i32): u64 {
  return (a >> bits) | (b << (64 - bits));
}

@inline function safe(dst: usize, src: usize, blocks: u32, tap: u64): bool {
  const bytes = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  return !ASC_FEATURE_THREADS && u64(src) + bytes + tap <= limit && u64(dst) + bytes <= limit;
}

@inline function bytes<Max>(dst: usize, src: usize, blocks: u32): void {
  const tap: u64 = isBoolean<Max>() ? 6 : 4;
  if (!safe(dst, src, blocks, tap)) {
    if (isBoolean<Max>()) nativeMax(dst, src, blocks);
    else nativeMin(dst, src, blocks);
    return;
  }
  const inner = isBoolean<Max>() ? 16 : 8;
  const outer = isBoolean<Max>() ? 24 : 16;
  while (blocks--) {
    const a = load<u64>(src);
    const b = load<u64>(src, 8);
    const c = isBoolean<Max>() ? load<u64>(src, 14) >> 16 : load<u64>(src, 12) >> 32;
    const p0 = byteExtremum<Max>(a, next(a, b, 8));
    const p1 = byteExtremum<Max>(b, next(b, c, 8));
    const p2 = byteExtremum<Max>(c, c >> 8);
    const q0 = byteExtremum<Max>(p0, next(p0, p1, inner));
    const q1 = byteExtremum<Max>(p1, next(p1, p2, inner));
    const q2 = byteExtremum<Max>(p2, p2 >> inner);
    const lo = byteExtremum<Max>(q0, next(q0, q1, outer));
    const hi = byteExtremum<Max>(q1, next(q1, q2, outer));
    publishLanePair<u8>(lo, hi);
    write(dst, lo, hi);
    dst += 16;
    src += 16;
  }
}

export function minimum5(dst: usize, src: usize, blocks: u32): void {
  bytes<i32>(dst, src, blocks);
}

export function maximum7(dst: usize, src: usize, blocks: u32): void {
  bytes<bool>(dst, src, blocks);
}

export function signedMaximum7(dst: usize, src: usize, blocks: u32): void {
  if (!safe(dst, src, blocks, 12)) {
    nativeSigned(dst, src, blocks);
    return;
  }
  while (blocks--) {
    const a = load<u64>(src);
    const b = load<u64>(src, 8);
    const c = load<u64>(src, 16);
    const d = load<u64>(src, 20) >> 32;
    const p0 = laneExtremum<i16, bool>(a, next(a, b, 16));
    const p1 = laneExtremum<i16, bool>(b, next(b, c, 16));
    const p2 = laneExtremum<i16, bool>(c, next(c, d, 16));
    const p3 = laneExtremum<i16, bool>(d, d >> 16);
    const q0 = laneExtremum<i16, bool>(p0, next(p0, p1, 32));
    const q1 = laneExtremum<i16, bool>(p1, next(p1, p2, 32));
    const q2 = laneExtremum<i16, bool>(p2, next(p2, p3, 32));
    const lo = laneExtremum<i16, bool>(q0, next(q0, q1, 48));
    const hi = laneExtremum<i16, bool>(q1, next(q1, q2, 48));
    publishLanePair<i16>(lo, hi);
    write(dst, lo, hi);
    dst += 16;
    src += 16;
  }
}
