// Prepare a reversed stream with a repeated border record at each end.
function extendBorders(records: StaticArray<v128>, border: i32): StaticArray<v128> {
  const last = records.length - 1;
  return records.fill(records[0], 0, border).fill(records[last], -border).reverse();
}

export function borderRecords(dst: usize, src: usize, blocks: i32): void {
  if (blocks <= 0) return;
  const records = new StaticArray<v128>(blocks);
  for (let i = 0; i < blocks; ++i) records[i] = v128.load(src + (usize(i) << 4));
  const bordered = extendBorders(records, max(1, blocks >> 4));
  for (let i = 0; i < blocks; ++i) v128.store(dst + (usize(i) << 4), bordered[i]);
}
