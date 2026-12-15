export { bitmapDifference, pcmMix, pcmResidual } from "../applications/buffers";

export function bitmapUnion(dst: usize, a: usize, b: usize, count: u32): u32 {
  const output = dst, first = a, second = b;
  while (count--) {
    v128.store(dst, v128.or(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
  return <u32>(dst - output) * 59 + <u32>(a - first) * 23 + <u32>(b - second) * 11 + count;
}
