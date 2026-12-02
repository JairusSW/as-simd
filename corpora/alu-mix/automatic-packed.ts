@inline function doubleField(x: v128): v128 {
  const carry = v128.and(i64x2.shr_u(x, 3), i8x16.splat(0x11));
  return v128.xor(v128.and(i64x2.shl(x, 1), i8x16.splat(-18)), v128.or(carry, i64x2.shl(carry, 1)));
}
export function fieldDouble(dst: usize, src: usize, unused: usize, n: u32): void {
  while (n--) {
    v128.store(dst, doubleField(v128.load(src)));
    src += 16; dst += 16;
  }
}
export function fourFieldDoubles(dst: usize, src: usize, unused: usize, n: u32): void {
  while (n--) {
    const x = v128.load(src);
    v128.store(dst, doubleField(doubleField(doubleField(doubleField(x)))));
    src += 16; dst += 16;
  }
}
export function countByteBits(dst: usize, src: usize, unused: usize, n: u32): void {
  while (n--) {
    v128.store(dst, i8x16.popcnt(v128.load(src)));
    src += 16; dst += 16;
  }
}
