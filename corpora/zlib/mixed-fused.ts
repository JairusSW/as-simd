import { copyAndUpdate } from "./fused";

// One vector slice followed by one pair of GP words. All terms use their
// position from the end of the same 32-byte group.
export function copyAndUpdateMixed(dst: usize, src: usize, len: u32, a: u32, b: u32): u64 {
  let vectorSum = i32x4.splat(0), vectorWeight = i32x4.splat(0), vectorPrior = i32x4.splat(0);
  let wordSum: u32 = 0, wordWeight: u32 = 0, wordPrior: u32 = 0;
  let i: u32 = 0;
  const mask: u64 = 0x00ff00ff00ff00ff;
  const ones: u64 = 0x0001000100010001;
  while (len - i >= 32) {
    const v = v128.load(src + i);
    v128.store(dst + i, v);
    vectorPrior = i32x4.add(vectorPrior, vectorSum);
    vectorSum = i32x4.add(vectorSum, i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(v)));
    vectorWeight = i32x4.add(vectorWeight, i32x4.add(
      i32x4.dot_i16x8_s(i16x8.extend_low_i8x16_u(v), i16x8(32,31,30,29,28,27,26,25)),
      i32x4.dot_i16x8_s(i16x8.extend_high_i8x16_u(v), i16x8(24,23,22,21,20,19,18,17))));
    const lo = load<u64>(src + i, 16);
    const hi = load<u64>(src + i, 24);
    store<u64>(dst + i, lo, 16);
    store<u64>(dst + i, hi, 24);
    const evenLo = lo & mask, evenHi = hi & mask;
    const pairLo = evenLo + ((lo >> 8) & mask);
    const pairHi = evenHi + ((hi >> 8) & mask);
    wordPrior += wordSum;
    wordSum += u32(((pairLo + pairHi) * ones) >> 48);
    wordWeight += u32((((evenLo + evenHi) * ones) +
      pairLo * 0x000f000d000b0009 + pairHi * 0x0007000500030001) >> 48);
    i += 32;
  }
  const weights = i32x4.add(vectorWeight, i32x4.shl(vectorPrior, 5));
  b += i * a + horizontal(weights) + wordWeight + (wordPrior << 5);
  a += horizontal(vectorSum) + wordSum;
  return copyAndUpdate(dst + i, src + i, len - i, a, b);
}

@inline function horizontal(v: v128): u32 {
  return u32(i32x4.extract_lane(v, 0) + i32x4.extract_lane(v, 1) +
    i32x4.extract_lane(v, 2) + i32x4.extract_lane(v, 3));
}
