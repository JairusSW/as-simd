// Pack complete eight-sample groups. The caller handles the partial byte.
@inline export function pack12Hand(p: usize, out: usize, n: u32, acc: u32): u32 {
  let i: u32 = 0;
  let carry = i32x4.splat(acc << 20);
  do {
    const v = v128.load(p + i * 2);
    const prev = i8x16.shuffle(carry, v, 12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27);
    const word = v128.or(v128.and(prev, i32x4.splat(0x00f00000)),
      v128.or(i32x4.shl(v128.and(v, i32x4.splat(0xfff0)), 4), i32x4.shr_u(v, 24)));
    const bytes = i8x16.shuffle(word, word, 2,1,0,6,5,4,10,9,8,14,13,12,0,0,0,0);
    v128.store64_lane(out, bytes, 0);
    v128.store32_lane(out, bytes, 2, 8);
    carry = v;
    out += 12;
    i += 8;
  } while (n - i >= 8);
  return i32x4.extract_lane(carry, 3) >>> 20;
}
