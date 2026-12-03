// Read the pre-swap and intermediate vectors after the final permutation.
export function vectorLive(p: usize, out: usize): void {
  const x = v128.load(p);
  const a = v128.xor(i16x8.shr_u(x, 8), i16x8.shl(x, 8));
  const b = v128.or(i32x4.shl(a, 24), i32x4.shr_u(a, 8));
  const c = v128.or(i64x2.shr_u(b, 32), i64x2.shl(b, 32));
  v128.store(out, c);
  v128.store(out + 16, b);
  v128.store(out + 32, a);
  v128.store(out + 48, x);
}

// Read the scalar loop's final locals, including the failed post-decrement.
export function scalarLive(dst: usize, src: usize, count: u32, out: usize): void {
  let x: u32 = 41, y: u32 = 73;
  while (count--) {
    x = load<u32>(src);
    y = (x >> 8 & 0x00ff00ff) | ((x & 0x00ff00ff) << 8);
    store<u32>(dst, rotl(y, 16));
    src += 4; dst += 4;
  }
  store<u32>(out, x);
  store<u32>(out + 4, y);
  store<u32>(out + 8, count);
  store<u32>(out + 12, src);
  store<u32>(out + 16, dst);
}

// A loop-carried word contributes to the stored value.
export function predict(dst: usize, src: usize, count: u32): void {
  let prev: u32 = 0;
  while (count--) {
    const x = load<u32>(src);
    store<u32>(dst, rotl(x, 8) ^ prev);
    prev = x; src += 4; dst += 4;
  }
}
