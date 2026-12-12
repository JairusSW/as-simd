import { lane, pairwiseSum } from "../../assembly/v128/word-memory";

@inline function sumPairs<T>(dst: usize, src: usize, blocks: u32): void {
  const limit = u64(memory.size()) << 16;
  const fits = u64(dst) + (u64(blocks) << 4) <= limit;
  while (blocks--) {
    const lo = pairwiseSum<T>(load<u64>(src), load<u64>(src, 8));
    const hi = lane.take_hi();
    if (!fits && u64(dst) + 16 > limit) unreachable();
    store<u64>(dst, lo);
    store<u64>(dst, hi, 8);
    dst += 16; src += 16;
  }
}

export function lumaPairs(dst: usize, src: usize, unused: usize, blocks: u32): void {
  sumPairs<u8>(dst, src, blocks);
}

export function gradientPairs(dst: usize, src: usize, unused: usize, blocks: u32): void {
  sumPairs<i8>(dst, src, blocks);
}

export function colorPairs(dst: usize, src: usize, unused: usize, blocks: u32): void {
  sumPairs<u16>(dst, src, blocks);
}

export function stereoPairs(dst: usize, src: usize, unused: usize, blocks: u32): void {
  sumPairs<i16>(dst, src, blocks);
}
