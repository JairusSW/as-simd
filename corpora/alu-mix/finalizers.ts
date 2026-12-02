// Batch the 64-bit avalanche steps used in AssemblyScript's Math.random seeding
// (MurmurHash3) and in the final stage of XXH64.
@inline function avalanche(x: v128, first: u64, second: u64, mid: i32, last: i32): v128 {
  x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, 33)), i64x2.splat(first));
  x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, mid)), i64x2.splat(second));
  return v128.xor(x, i64x2.shr_u(x, last));
}

export function murmurFinalizer(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, avalanche(v128.load(src), 0xff51afd7ed558ccd, 0xc4ceb9fe1a85ec53, 33, 33));
    src += 16;
    dst += 16;
  }
}

export function xxhFinalizer(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, avalanche(v128.load(src), 0xc2b2ae3d27d4eb4f, 0x165667b19e3779f9, 29, 32));
    src += 16;
    dst += 16;
  }
}
