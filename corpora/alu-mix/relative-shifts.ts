const multiplierA: u64 = 0xbf58476d1ce4e5b9;
const multiplierB: u64 = 0x94d049bb133111eb;

export function relativeHash(dst: usize, src: usize, base: usize, shift: i32, blocks: u32): void {
  while (blocks--) {
    let x = v128.load(src);
    x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, shift)), i64x2.splat(multiplierA));
    x = i64x2.mul(v128.xor(x, i64x2.shr_u(x, 27)), i64x2.splat(multiplierB));
    v128.store(dst + (src - base), v128.xor(x, i64x2.shr_u(x, shift)));
    src += 16;
  }
}
