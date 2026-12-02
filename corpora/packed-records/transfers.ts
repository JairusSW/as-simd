export function fillRecords(
  records: StaticArray<v128>,
  src: usize,
  blocks: i32,
): void {
  for (let i = 0; i < blocks; i++)
    records[i] = v128.load(src + (usize(i) << 4));
}

export function writeReversed(
  dst: usize,
  records: StaticArray<v128>,
  blocks: i32,
): void {
  for (let i = 0; i < blocks; i++)
    v128.store(dst + (usize(i) << 4), records[blocks - i - 1]);
}
