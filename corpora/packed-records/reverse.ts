// Snapshot a stream of 16-byte records so in-place and overlapping reversal
// has the same result as reversal between disjoint spans.
function records(length: i32): StaticArray<v128> {
  return new StaticArray<v128>(length);
}

export function reverseRecords(dst: usize, src: usize, blocks: i32): void {
  const tmp = records(blocks);
  for (let i = 0; i < blocks; i++) tmp[i] = v128.load(src + (usize(i) << 4));
  for (let i = 0; i < blocks; i++) {
    v128.store(dst + (usize(i) << 4), tmp[blocks - i - 1]);
  }
}
