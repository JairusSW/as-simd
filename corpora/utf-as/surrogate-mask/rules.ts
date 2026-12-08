export function mask(ptr: usize, out: usize): i32 {
  const v = v128.load(ptr);
  const a = i32x4.extract_lane(v, 0);
  const b = i32x4.extract_lane(v, 1);
  const c = i32x4.extract_lane(v, 2);
  const bits = i32(a < -19) | (i32(b < -19) << 1) | (i32(c < -19) << 2);
  store<i32>(out, a ^ b ^ c);
  return bits;
}

export function differentBits(ptr: usize): i32 {
  const v = v128.load(ptr);
  return i32(i32x4.extract_lane(v, 1) < -19) |
    (i32(i32x4.extract_lane(v, 0) < -19) << 1) |
    (i32(i32x4.extract_lane(v, 2) < -19) << 2);
}

export function tags(ptr: usize, out: usize): void {
  const v = v128.load(ptr);
  const low = i32x4.add(v128.and(v, i32x4.splat(0x7ff)), i32x4.splat(0x8000));
  const high = i32x4.add(v128.and(v, i32x4.splat(0x3f)), i32x4.splat(0x40));
  v128.store(out, v128.or(low, i32x4.shl(high, 16)));
}

export function carry(ptr: usize, out: usize): void {
  const v = v128.load(ptr);
  const low = i32x4.add(v128.and(v, i32x4.splat(0x7ff)), i32x4.splat(0x8000));
  const high = i32x4.add(v128.and(v, i32x4.splat(0x7f)), i32x4.splat(0x40));
  v128.store(out, v128.or(low, i32x4.shl(high, 16)));
}
