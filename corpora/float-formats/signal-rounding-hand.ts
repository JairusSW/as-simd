export { pseudoClamp32, quantizeEnvelope32 } from "./signal";

@inline function gridWidth(start: v128, end: v128): v128 {
  return f64x2.max(f64x2.neg(f64x2.sub(start, end)), f64x2.splat(0));
}

export function gridOverlap64(dst: usize, left: usize, right: usize, blocks: u32): void {
  const span = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  if (sizeof<usize>() == 4 && !ASC_FEATURE_THREADS &&
      u64(dst) + span <= limit && u64(left) + span <= limit && u64(right) + span <= limit &&
      (dst <= left || u64(left) + span <= u64(dst)) && (dst <= right || u64(right) + span <= u64(dst))) {
    while (blocks >= 4) {
      const a = f64x2.ceil(v128.load(left));
      const b = f64x2.ceil(v128.load(left, 16));
      const c = f64x2.ceil(v128.load(left, 32));
      const d = f64x2.ceil(v128.load(left, 48));
      const x = f64x2.floor(v128.load(right));
      const y = f64x2.floor(v128.load(right, 16));
      const z = f64x2.floor(v128.load(right, 32));
      const w = f64x2.floor(v128.load(right, 48));
      v128.store(dst, gridWidth(a, x));
      v128.store(dst, gridWidth(b, y), 16);
      v128.store(dst, gridWidth(c, z), 32);
      v128.store(dst, gridWidth(d, w), 48);
      dst += 64;
      left += 64;
      right += 64;
      blocks -= 4;
    }
  }
  while (blocks--) {
    const start = f64x2.ceil(v128.load(left));
    const end = f64x2.floor(v128.load(right));
    v128.store(dst, gridWidth(start, end));
    dst += 16;
    left += 16;
    right += 16;
  }
}
