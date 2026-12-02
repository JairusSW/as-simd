// Each representation preserves the payload and all non-sign bits, including NaNs.
@inline function vector(dst: usize, a: usize, b: usize, sign: bool): void {
  const x = v128.load(a);
  if (sign) v128.store(dst, v128.bitselect(v128.load(b), x, i32x4.splat(i32.MIN_VALUE)));
  else v128.store(dst, f32x4.abs(x));
}

@inline function word(a: usize, b: usize, sign: bool): u64 {
  const x = load<u64>(a) & 0x7fffffff7fffffff;
  return sign ? x | (load<u64>(b) & 0x8000000080000000) : x;
}

@inline function scalarFloat(a: usize, b: usize, sign: bool): f32 {
  const x = load<f32>(a);
  return sign ? copysign<f32>(x, load<f32>(b)) : abs<f32>(x);
}

@inline function block(dst: usize, a: usize, b: usize, sign: bool, unit: i32): void {
  if (unit == 0) {
    vector(dst, a, b, sign);
  } else if (unit == 1) {
    const x = word(a, b, sign), y = word(a + 8, b + 8, sign);
    store<u64>(dst, y, 8); store<u64>(dst, x);
  } else {
    const x = scalarFloat(a, b, sign), y = scalarFloat(a + 4, b + 4, sign);
    const z = scalarFloat(a + 8, b + 8, sign), w = scalarFloat(a + 12, b + 12, sign);
    store<f32>(dst, w, 12); store<f32>(dst, z, 8);
    store<f32>(dst, y, 4); store<f32>(dst, x);
  }
}

@inline function apply(dst: usize, a: usize, b: usize, n: u32, sign: bool): void {
  while (n >= 3) {
    block(dst, a, b, sign, AS_SIMD_FLOAT_SCHEDULE / 100);
    block(dst + 16, a + 16, b + 16, sign, (AS_SIMD_FLOAT_SCHEDULE / 10) % 10);
    block(dst + 32, a + 32, b + 32, sign, AS_SIMD_FLOAT_SCHEDULE % 10);
    dst += 48; a += 48; b += 48; n -= 3;
  }
  while (n--) {
    vector(dst, a, b, sign);
    dst += 16; a += 16; b += 16;
  }
}

export function rectify(dst: usize, a: usize, b: usize, n: u32): void {
  apply(dst, a, b, n, false);
}
export function copyPolarity(dst: usize, a: usize, b: usize, n: u32): void {
  apply(dst, a, b, n, true);
}
