import { update } from "./encode";

// Match the zlib runner's pointer and length convention for a read-only input.
export function adlerScan(dst: usize, input: usize, unused: usize, blocks: u32): u32 {
  let left = blocks << 4;
  let a: u32 = 1;
  let b: u32 = 0;
  while (left) {
    const size = min<u32>(left, 5552);
    const pair = update(input, input + size, a, b);
    a = u32(pair) % 65521;
    b = u32(pair >> 32) % 65521;
    input += size;
    left -= size;
  }
  return (b << 16) | a;
}
