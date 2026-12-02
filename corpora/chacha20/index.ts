// One ChaCha20 block in four vector rows. The input is the 16-word state
// (constants, key, counter and nonce); the output is the 64-byte keystream.
@inline function rot16(x: v128): v128 {
  if (HAND) return i8x16.shuffle(x, x, 2,3,0,1, 6,7,4,5, 10,11,8,9, 14,15,12,13);
  return v128.or(i32x4.shl(x, 16), i32x4.shr_u(x, 16));
}
@inline function rot8(x: v128): v128 {
  if (HAND) return i8x16.shuffle(x, x, 3,0,1,2, 7,4,5,6, 11,8,9,10, 15,12,13,14);
  return v128.or(i32x4.shl(x, 8), i32x4.shr_u(x, 24));
}
export function chachaBlocks(dst: usize, src: usize, unused: usize, vectors: u32): void {
  while (vectors >= 4) {
    const a0 = v128.load(src), b0 = v128.load(src, 16);
    const c0 = v128.load(src, 32), d0 = v128.load(src, 48);
    let a = a0, b = b0, c = c0, d = d0;
    for (let round = 0; round < 20; ++round) {
      a = i32x4.add(a, b);
      d = rot16(v128.xor(d, a));
      c = i32x4.add(c, d);
      b = v128.xor(b, c);
      b = v128.or(i32x4.shl(b, 12), i32x4.shr_u(b, 20));
      a = i32x4.add(a, b);
      d = rot8(v128.xor(d, a));
      c = i32x4.add(c, d);
      b = v128.xor(b, c);
      b = v128.or(i32x4.shl(b, 7), i32x4.shr_u(b, 25));
      if ((round & 1) == 0) {
        b = i32x4.shuffle(b, b, 1,2,3,0);
        d = i32x4.shuffle(d, d, 3,0,1,2);
      } else {
        b = i32x4.shuffle(b, b, 3,0,1,2);
        d = i32x4.shuffle(d, d, 1,2,3,0);
      }
      c = i32x4.shuffle(c, c, 2,3,0,1);
    }
    v128.store(dst, i32x4.add(a0, a));
    v128.store(dst, i32x4.add(b0, b), 16);
    v128.store(dst, i32x4.add(c0, c), 32);
    v128.store(dst, i32x4.add(d0, d), 48);
    vectors -= 4;
    src += 64;
    dst += 64;
  }
}
