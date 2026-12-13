// Real gain stages clip at the destination lane's limits.
@inline function audio2(x: v128): v128 {
  if (HAND) return i16x8.add_sat_s(x, x);
  return i16x8.narrow_i32x4_s(
    i32x4.shl(i32x4.extend_low_i16x8_s(x), 1),
    i32x4.shl(i32x4.extend_high_i16x8_s(x), 1),
  );
}

@inline function audio4(x: v128): v128 {
  if (HAND) {
    const doubled = i16x8.add_sat_s(x, x);
    return i16x8.add_sat_s(doubled, doubled);
  }
  const gain = i16x8.splat(4);
  return i16x8.narrow_i32x4_s(
    i32x4.extmul_low_i16x8_s(x, gain),
    i32x4.extmul_high_i16x8_s(x, gain),
  );
}

@inline function luma3(x: v128): v128 {
  if (HAND) return i8x16.add_sat_u(i8x16.add_sat_u(x, x), x);
  return i8x16.narrow_i16x8_u(
    i16x8.mul(i16x8.extend_low_i8x16_u(x), i16x8.splat(3)),
    i16x8.mul(i16x8.extend_high_i8x16_u(x), i16x8.splat(3)),
  );
}

@inline function invert2(x: v128): v128 {
  if (HAND) {
    const inverted = i16x8.sub_sat_s(i16x8.splat(0), x);
    return i16x8.add_sat_s(inverted, inverted);
  }
  return i16x8.narrow_i32x4_s(
    i32x4.mul(i32x4.extend_low_i16x8_s(x), i32x4.splat(-2)),
    i32x4.mul(i32x4.extend_high_i16x8_s(x), i32x4.splat(-2)),
  );
}

export function pcmGain2(dst: usize, a: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, audio2(v128.load(a)));
    dst += 16; a += 16;
  }
}

export function pcmGain4(dst: usize, a: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, audio4(v128.load(a)));
    dst += 16; a += 16;
  }
}

export function lumaGain3(dst: usize, a: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, luma3(v128.load(a)));
    dst += 16; a += 16;
  }
}

export function pcmInvertGain2(dst: usize, a: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, invert2(v128.load(a)));
    dst += 16; a += 16;
  }
}
