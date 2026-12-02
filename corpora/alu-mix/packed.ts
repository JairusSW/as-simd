// GF(16) doubling acts on sixteen four-bit elements per scalar word.
// The second kernel counts the bits in eight separate bytes per word.
@inline function packed(x: u64, gf: bool): u64 {
  if (gf) {
    const carry = (x >> 3) & 0x1111111111111111;
    return ((x << 1) & 0xeeeeeeeeeeeeeeee) ^ (carry | (carry << 1));
  }
  x -= (x >> 1) & 0x5555555555555555;
  x = (x & 0x3333333333333333) + ((x >> 2) & 0x3333333333333333);
  return (x + (x >> 4)) & 0x0f0f0f0f0f0f0f0f;
}
@inline function vector(x: v128, gf: bool): v128 {
  if (!gf) return i8x16.popcnt(x);
  const carry = v128.and(i64x2.shr_u(x, 3), i8x16.splat(0x11));
  return v128.xor(v128.and(i64x2.shl(x, 1), i8x16.splat(-18)), v128.or(carry, i64x2.shl(carry, 1)));
}
@inline function step(dst: usize, src: usize, gp: bool, gf: bool, deep: bool): void {
  if (gp) {
    let a = packed(load<u64>(src), gf), b = packed(load<u64>(src, 8), gf);
    if (deep) {
      a = packed(packed(packed(a, gf), gf), gf);
      b = packed(packed(packed(b, gf), gf), gf);
    }
    store<u64>(dst, a); store<u64>(dst, b, 8);
  } else {
    let x = vector(v128.load(src), gf);
    if (deep) x = vector(vector(vector(x, gf), gf), gf);
    v128.store(dst, x);
  }
}
@inline function run(dst: usize, src: usize, n: u32, gf: bool, deep: bool): void {
  while (n >= 4) {
    step(dst, src, AS_SIMD_GP_BLOCKS >= 3, gf, deep);
    step(dst + 16, src + 16, AS_SIMD_GP_BLOCKS >= 1, gf, deep);
    step(dst + 32, src + 32, AS_SIMD_GP_BLOCKS == 4, gf, deep);
    step(dst + 48, src + 48, AS_SIMD_GP_BLOCKS >= 2, gf, deep);
    src += 64; dst += 64; n -= 4;
  }
  while (n--) {
    step(dst, src, AS_SIMD_GP_BLOCKS == 4, gf, deep);
    src += 16; dst += 16;
  }
}
export function fieldDouble(dst: usize, src: usize, unused: usize, n: u32): void { run(dst, src, n, true, false); }
export function fourFieldDoubles(dst: usize, src: usize, unused: usize, n: u32): void { run(dst, src, n, true, true); }
export function countByteBits(dst: usize, src: usize, unused: usize, n: u32): void { run(dst, src, n, false, false); }
