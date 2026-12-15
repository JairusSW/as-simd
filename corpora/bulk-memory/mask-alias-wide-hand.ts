import { compositeChanges as compositeLoop, unmaskedChanges as changeLoop } from "./mask-alias-wide";

@inline function span(dst: usize, a: usize, b: usize, c: usize, d: usize, blocks: u32): u32 {
  if (blocks < 16 || blocks >= 0x10000000) return 0;
  const bytes = blocks << 4;
  const limit = u64(memory.size()) << 16;
  return u64(dst) + bytes <= limit && u64(a) + bytes <= limit && u64(b) + bytes <= limit &&
    u64(c) + bytes <= limit && u64(d) + bytes <= limit ? bytes : 0;
}

export function unmaskedChanges(dst: usize, before: usize, after: usize, maskA: usize, maskB: usize, blocks: u32): void {
  const bytes = before == after ? span(dst, before, after, maskA, maskB, blocks) : 0;
  if (bytes) {
    memory.fill(dst, 0, bytes);
    return;
  }
  changeLoop(dst, before, after, maskA, maskB, blocks);
}

export function compositeChanges(dst: usize, a: usize, b: usize, maskA: usize, maskB: usize, blocks: u32): void {
  const bytes = a == b || maskA == maskB ? span(dst, a, b, maskA, maskB, blocks) : 0;
  if (bytes && (dst <= a || dst - a >= bytes)) {
    if (dst != a) memory.copy(dst, a, bytes);
    return;
  }
  compositeLoop(dst, a, b, maskA, maskB, blocks);
}
