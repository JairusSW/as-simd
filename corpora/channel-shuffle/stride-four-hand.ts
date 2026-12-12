export { splitRedGreen } from "./hand";

@inline function pair(value: u64): u64 {
  return (value & 255) | ((value >> 24) & 0xff00);
}

export function splitBlueAlpha(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const al = load<u64>(a), ah = load<u64>(a, 8);
    const bl = load<u64>(b), bh = load<u64>(b, 8);
    const blue = pair(al >> 16) | (pair(ah >> 16) << 16) | (pair(bl >> 16) << 32) | (pair(bh >> 16) << 48);
    const alpha = pair(al >> 24) | (pair(ah >> 24) << 16) | (pair(bl >> 24) << 32) | (pair(bh >> 24) << 48);
    store<u64>(dst, alpha, 8);
    store<u64>(dst, blue);
    dst += 16; a += 16; b += 16;
  }
}
