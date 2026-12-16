@inline function repaired(a: v128, b: v128): v128 {
  const product = i16x8.relaxed_q15mulr_s(a, b);
  return i16x8.add(product, i16x8.eq(product, i16x8.splat(-32768)));
}

export function variableWindow(dst: usize, src: usize, window: usize, count: u32): void {
  while (count--) {
    const a = v128.load(src), b = v128.load(window);
    if (isDefined(AS_SIMD_Q15_HAND)) {
      v128.store(dst, repaired(a, b));
    } else {
      const lo = i32x4.extmul_low_i16x8_s(a, b);
      const hi = i32x4.extmul_high_i16x8_s(a, b);
      const bias = i32x4.splat(16384);
      v128.store(dst, i16x8.narrow_i32x4_s(i32x4.shr_s(i32x4.add(lo, bias), 15),
        i32x4.shr_s(i32x4.add(hi, bias), 15)));
    }
    dst += 16;
    src += 16;
    window += 16;
  }
}

export function saturatingMix(dst: usize, src: usize, window: usize, count: u32): void {
  while (count--) {
    const a = v128.load(src), b = v128.load(window);
    const scaled = isDefined(AS_SIMD_Q15_HAND) ? repaired(a, b) : i16x8.q15mulr_sat_s(a, b);
    v128.store(dst, i16x8.add_sat_s(v128.load(dst), scaled));
    dst += 16;
    src += 16;
    window += 16;
  }
}

export function stereoGain(dst: usize, src: usize, unused: usize, count: u32): void {
  while (count--) {
    const value = v128.load(src);
    const gain = i16x8(24576, -21357, 24576, -21357, 24576, -21357, 24576, -21357);
    v128.store(dst, isDefined(AS_SIMD_Q15_HAND) ?
      i16x8.relaxed_q15mulr_s(value, gain) : i16x8.q15mulr_sat_s(value, gain));
    dst += 16;
    src += 16;
  }
}

export function positiveWindow(dst: usize, src: usize, window: usize, count: u32): void {
  while (count--) {
    const a = v128.load(src), gain = i16x8.max_s(v128.load(window), i16x8.splat(0));
    v128.store(dst, isDefined(AS_SIMD_Q15_HAND) ?
      i16x8.relaxed_q15mulr_s(a, gain) : i16x8.q15mulr_sat_s(a, gain));
    dst += 16;
    src += 16;
    window += 16;
  }
}

export function reversePhase(dst: usize, src: usize, unused: usize, count: u32): void {
  while (count--) {
    const input = v128.load(src);
    v128.store(dst, isDefined(AS_SIMD_Q15_HAND) ?
      i16x8.sub_sat_s(i16x8.splat(0), input) : i16x8.q15mulr_sat_s(i16x8.splat(-32768), input));
    dst += 16;
    src += 16;
  }
}
