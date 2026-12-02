export function borderRecords(dst: usize, src: usize, blocks: i32): void {
  if (blocks <= 0) return;
  // Snapshot before the first output write so overlapping streams remain valid.
  const snapshot = new StaticArray<v128>(blocks);
  memory.copy(changetype<usize>(snapshot), src, usize(blocks) << 4);
  const border = max(1, blocks >> 4);
  for (let i = 0; i < blocks; ++i) {
    const reverse = blocks - 1 - i;
    const index = i < border ? blocks - 1 : reverse < border ? 0 : reverse;
    v128.store(dst + (usize(i) << 4), unchecked(snapshot[index]));
  }
}
