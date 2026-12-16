@inline function codes<T>(a: v128, b: v128, first: f32, second: f32): v128 {
  const x = isSigned<T>() ? f32x4.convert_i32x4_s(a) : f32x4.convert_i32x4_u(a);
  const y = isSigned<T>() ? f32x4.convert_i32x4_s(b) : f32x4.convert_i32x4_u(b);
  return i32x4.trunc_sat_f32x4_s(f32x4.nearest(f32x4.add(
    f32x4.mul(x, f32x4.splat(first)), f32x4.mul(y, f32x4.splat(second)))));
}

@inline function half<T>(a: v128, b: v128, first: f32, second: f32): v128 {
  const lo = codes<T>(isSigned<T>() ? i32x4.extend_low_i16x8_s(a) : i32x4.extend_low_i16x8_u(a),
    isSigned<T>() ? i32x4.extend_low_i16x8_s(b) : i32x4.extend_low_i16x8_u(b), first, second);
  const hi = codes<T>(isSigned<T>() ? i32x4.extend_high_i16x8_s(a) : i32x4.extend_high_i16x8_u(a),
    isSigned<T>() ? i32x4.extend_high_i16x8_s(b) : i32x4.extend_high_i16x8_u(b), first, second);
  return isSigned<T>() ? i16x8.narrow_i32x4_s(lo, hi) : i16x8.narrow_i32x4_u(lo, hi);
}

@inline function packed<T>(x: v128, y: v128, quarter: bool): v128 {
  const sign = i8x16.splat(isSigned<T>() ? <i8>0x80 : 0);
  const a = v128.xor(x, sign), b = v128.xor(y, sign);
  const diff = v128.xor(x, y);
  const one = i8x16.splat(1);
  if (!quarter) {
    const hi = i8x16.avgr_u(a, b);
    return v128.xor(i8x16.sub(hi, v128.and(v128.and(diff, hi), one)), sign);
  }
  const up = i8x16.avgr_u(a, v128.not(i8x16.avgr_u(v128.not(a), v128.not(b))));
  const tie = i8x16.eq(v128.and(diff, i8x16.splat(3)), i8x16.splat(2));
  return v128.xor(i8x16.sub(up, v128.and(v128.and(tie, up), one)), sign);
}

@inline function blend<T>(dst: usize, a: usize, b: usize, blocks: u32, first: f32, second: f32): void {
  while (blocks--) {
    const x = v128.load(a), y = v128.load(b);
    if (HAND) v128.store(dst, packed<T>(x, y, first == 0.75));
    else {
      const lo = half<T>(isSigned<T>() ? i16x8.extend_low_i8x16_s(x) : i16x8.extend_low_i8x16_u(x),
        isSigned<T>() ? i16x8.extend_low_i8x16_s(y) : i16x8.extend_low_i8x16_u(y), first, second);
      const hi = half<T>(isSigned<T>() ? i16x8.extend_high_i8x16_s(x) : i16x8.extend_high_i8x16_u(x),
        isSigned<T>() ? i16x8.extend_high_i8x16_s(y) : i16x8.extend_high_i8x16_u(y), first, second);
      v128.store(dst, isSigned<T>() ? i8x16.narrow_i16x8_s(lo, hi) : i8x16.narrow_i16x8_u(lo, hi));
    }
    a += 16;
    b += 16;
    dst += 16;
  }
}

export function lumaQuarter(dst: usize, a: usize, b: usize, blocks: u32): void {
  blend<u8>(dst, a, b, blocks, 0.75, 0.25);
}

export function exposureBytes(dst: usize, a: usize, b: usize, blocks: u32): void {
  blend<u8>(dst, a, b, blocks, 0.5, 0.5);
}

export function featureQuarter(dst: usize, a: usize, b: usize, blocks: u32): void {
  blend<i8>(dst, a, b, blocks, 0.75, 0.25);
}

export function featureMean(dst: usize, a: usize, b: usize, blocks: u32): void {
  blend<i8>(dst, a, b, blocks, 0.5, 0.5);
}
