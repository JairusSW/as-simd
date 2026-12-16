@inline function bits(value: v128): u32 {
  return u32(popcnt(i64x2.extract_lane(value, 0)) + popcnt(i64x2.extract_lane(value, 1)));
}

@inline function combine(a: v128, b: v128, operation: i32): v128 {
  if (operation == 0) return v128.and(a, b);
  if (operation == 1) return v128.xor(a, b);
  return v128.or(a, b);
}

@inline function storeCount(dst: usize, a: usize, b: usize, operation: i32): v128 {
  const result = combine(v128.load(a), v128.load(b), operation);
  v128.store(dst, result);
  return result;
}

@inline function process(dst: usize, a: usize, b: usize, count: u32, operation: i32): u32 {
  let total: u32 = 0;
  while (count >= 124) {
    let x = i8x16.splat(0), y = i8x16.splat(0), z = i8x16.splat(0), w = i8x16.splat(0);
    for (let i = 0; i < 31; ++i) {
      x = i8x16.add(x, i8x16.popcnt(storeCount(dst, a, b, operation)));
      y = i8x16.add(y, i8x16.popcnt(storeCount(dst + 16, a + 16, b + 16, operation)));
      z = i8x16.add(z, i8x16.popcnt(storeCount(dst + 32, a + 32, b + 32, operation)));
      w = i8x16.add(w, i8x16.popcnt(storeCount(dst + 48, a + 48, b + 48, operation)));
      dst += 64;
      a += 64;
      b += 64;
    }
    const low = i16x8.add(i16x8.extadd_pairwise_i8x16_u(x), i16x8.extadd_pairwise_i8x16_u(y));
    const high = i16x8.add(i16x8.extadd_pairwise_i8x16_u(z), i16x8.extadd_pairwise_i8x16_u(w));
    const sum = i32x4.extadd_pairwise_i16x8_u(i16x8.add(low, high));
    total += i32x4.extract_lane(sum, 0) + i32x4.extract_lane(sum, 1) +
      i32x4.extract_lane(sum, 2) + i32x4.extract_lane(sum, 3);
    count -= 124;
  }
  while (count--) {
    total += bits(storeCount(dst, a, b, operation));
    dst += 16;
    a += 16;
    b += 16;
  }
  return total;
}

export function markIntersection(dst: usize, a: usize, b: usize, count: u32): u32 {
  return process(dst, a, b, count, 0);
}

export function markChange(dst: usize, a: usize, b: usize, count: u32): u32 {
  return process(dst, a, b, count, 1);
}

export function markUnion(dst: usize, a: usize, b: usize, count: u32): u32 {
  return process(dst, a, b, count, 2);
}
