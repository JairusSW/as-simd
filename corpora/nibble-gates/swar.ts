// Sixteen independent four-bit substitution boxes in a 64-bit word.
@inline function substitute(x: u64): u64 {
  const ones: u64 = 0x1111111111111111;
  const a = x & ones, b = (x >> 1) & ones;
  const c = (x >> 2) & ones, d = (x >> 3) & ones;
  const bc = b & c, bd = b & d, cd = c & d;
  const abc = a & bc, cubic = (a & bd) ^ (a & cd);
  const y0 = a ^ c ^ bc ^ d;
  const y1 = b ^ abc ^ d ^ bd ^ cd ^ cubic;
  const y2 = ones ^ (a & b) ^ c ^ d ^ (a & d) ^ bd ^ cubic;
  const y3 = ones ^ a ^ b ^ bc ^ abc ^ d ^ cubic;
  return y0 | (y1 << 1) | (y2 << 2) | (y3 << 3);
}
export function presentSubstitution(dst: usize, src: usize, n: u32): void {
  let words = <u64>n * 2;
  while (words--) {
    store<u64>(dst, substitute(load<u64>(src)));
    src += 8;
    dst += 8;
  }
}
