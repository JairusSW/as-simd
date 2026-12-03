@inline function multiply(a: v128, b: v128): v128 {
  if (HAND) return i16x8.q15mulr_sat_s(a, b);
  const bias = i32x4.splat(16384);
  const lo = i32x4.extmul_low_i16x8_s(a, b);
  const hi = i32x4.extmul_high_i16x8_s(a, b);
  return i16x8.narrow_i32x4_s(i32x4.shr_s(i32x4.add(lo, bias), 15),
    i32x4.shr_s(i32x4.add(hi, bias), 15));
}

export function applyWindow(dst: usize, samples: usize, window: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, multiply(v128.load(samples), v128.load(window)));
    dst += 16; samples += 16; window += 16;
  }
}

export function mixWindowed(dst: usize, samples: usize, window: usize, blocks: u32): void {
  while (blocks--) {
    const value = multiply(v128.load(samples), v128.load(window));
    v128.store(dst, i16x8.add_sat_s(v128.load(dst), value));
    dst += 16; samples += 16; window += 16;
  }
}
