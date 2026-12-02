// Four independent vectors, with the same schedule and number of rounds
// for every mix. Scalar blocks load two independent 64-bit lanes.
@inline function word(x: u64, kind: i32): u64 {
  if (kind == 0) {
    x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9;
    x = (x ^ (x >> 27)) * 0x94d049bb133111eb;
    return x ^ (x >> 31);
  }
  x ^= x << 13;
  x ^= x >> 7;
  return x ^ (x << 17);
}
@inline function vec(x: v128, kind: i32): v128 {
  if (kind == 0) {
    x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, 30)), i64x2.splat(0xbf58476d1ce4e5b9));
    x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, 27)), i64x2.splat(0x94d049bb133111eb));
    return v128.xor(x, i64x2.shr_u(x, 31));
  }
  x = v128.xor(x, i64x2.shl(x, 13));
  x = v128.xor(x, i64x2.shr_u(x, 7));
  return v128.xor(x, i64x2.shl(x, 17));
}
@inline function block(dst: usize, src: usize, gp: bool, kind: i32, rounds: i32): void {
  if (gp) {
    let a = load<u64>(src), b = load<u64>(src, 8);
    a = word(a, kind); b = word(b, kind);
    if (rounds == 4) {
      a = word(word(word(a, kind), kind), kind);
      b = word(word(word(b, kind), kind), kind);
    }
    store<u64>(dst, a); store<u64>(dst, b, 8);
  } else {
    let x = vec(v128.load(src), kind);
    if (rounds == 4) x = vec(vec(vec(x, kind), kind), kind);
    v128.store(dst, x);
  }
}
@inline function run(dst: usize, src: usize, blocks: u32, kind: i32, rounds: i32): void {
  while (blocks >= 4) {
    block(dst, src, AS_SIMD_GP_BLOCKS >= 3, kind, rounds);
    block(dst + 16, src + 16, AS_SIMD_GP_BLOCKS >= 1, kind, rounds);
    block(dst + 32, src + 32, AS_SIMD_GP_BLOCKS == 4, kind, rounds);
    block(dst + 48, src + 48, AS_SIMD_GP_BLOCKS >= 2, kind, rounds);
    dst += 64;
    src += 64;
    blocks -= 4;
  }
  while (blocks--) {
    block(dst, src, AS_SIMD_GP_BLOCKS == 4, kind, rounds);
    dst += 16;
    src += 16;
  }
}
export function finalize64(dst: usize, src: usize, unused: usize, n: u32): void { run(dst, src, n, 0, 1); }
export function xorshift64(dst: usize, src: usize, unused: usize, n: u32): void { run(dst, src, n, 1, 1); }
export function fourFinalizers(dst: usize, src: usize, unused: usize, n: u32): void { run(dst, src, n, 0, 4); }
export function fourXorshifts(dst: usize, src: usize, unused: usize, n: u32): void { run(dst, src, n, 1, 4); }
