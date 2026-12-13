@inline
function boostPcm(x: v128): v128 {
  const lo = i32x4.shl(i32x4.extend_low_i16x8_s(x), 1);
  const hi = i32x4.shl(i32x4.extend_high_i16x8_s(x), 1);
  return i16x8.narrow_i32x4_s(lo, hi);
}

@inline
function amplifyPcm(x: v128): v128 {
  const gain = i16x8.splat(4);
  const lo = i32x4.extmul_low_i16x8_s(x, gain);
  const hi = i32x4.extmul_high_i16x8_s(x, gain);
  return i16x8.narrow_i32x4_s(lo, hi);
}

export function pcmGain2(dst: usize, a: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, boostPcm(v128.load(a)));
    dst += 16; a += 16;
  }
}

export function pcmGain4(dst: usize, a: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, amplifyPcm(v128.load(a)));
    dst += 16; a += 16;
  }
}

export function lumaGain2(dst: usize, a: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a);
    const lo = i16x8.shl(i16x8.extend_low_i8x16_u(x), 1);
    const hi = i16x8.shl(i16x8.extend_high_i8x16_u(x), 1);
    v128.store(dst, i8x16.narrow_i16x8_u(lo, hi));
    dst += 16; a += 16;
  }
}

export function lumaGain4(dst: usize, a: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(a);
    const gain = i16x8.splat(4);
    const lo = i16x8.mul(i16x8.extend_low_i8x16_u(x), gain);
    const hi = i16x8.mul(gain, i16x8.extend_high_i8x16_u(x));
    v128.store(dst, i8x16.narrow_i16x8_u(lo, hi));
    dst += 16; a += 16;
  }
}
