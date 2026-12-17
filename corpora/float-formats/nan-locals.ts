// Canonicalize NaNs and clear the sign bit for a nonnegative magnitude stream.
export function magnitudeF32(dst: usize, src: usize, blocks: i32): void {
  const inf = i32x4.splat(0x7f800000);
  const sign = i32x4.splat(0x7fffffff);
  const canonical = i32x4.splat(0x7fc00000);
  for (let i = 0; i < blocks; i++, src += 16, dst += 16) {
    const magnitude = v128.and(v128.load(src), sign);
    const nan = i32x4.gt_u(magnitude, inf);
    v128.store(dst, v128.bitselect(canonical, magnitude, nan));
  }
}

export function magnitudeF64(dst: usize, src: usize, blocks: i32): void {
  const inf = i64x2.splat(0x7ff0000000000000);
  const sign = i64x2.splat(0x7fffffffffffffff);
  const canonical = i64x2.splat(0x7ff8000000000000);
  for (let i = 0; i < blocks; i++, src += 16, dst += 16) {
    const magnitude = v128.and(v128.load(src), sign);
    const ordered = i64x2.ge_s(inf, magnitude);
    v128.store(dst, v128.bitselect(magnitude, canonical, ordered));
  }
}
