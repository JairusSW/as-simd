@inline function update(dst: usize, a: v128, b: v128, kind: i32): i32 {
  v128.store(dst, v128.xor(a, b));
  if (kind == 0) return i8x16.bitmask(i8x16.eq(a,b)) == 65535;
  if (kind == 1) return i16x8.bitmask(i16x8.eq(a,b)) == 255;
  return i32x4.bitmask(i32x4.eq(a,b));
}

export function run(dst: usize, a: usize, b: usize, n: u32, kind: i32): i32 {
  let sum = 0;
  while (n--) {
    sum += update(dst, v128.load(a), v128.load(b), kind);
    a += 16; b += 16; dst += 16;
  }
  return sum + i32(n);
}
export function fixed(dst: usize, a: usize, b: usize, n: u32): i32 {
  let sum = 0;
  while (n--) {
    sum += update(dst, v128.load(a), v128.load(b), 1);
    a += 16; b += 16; dst += 16;
  }
  return sum + i32(n);
}
