// Snapshot a record stream, slide one half over the other and emit it in reverse.
export function slideRecords(dst: usize, src: usize, blocks: i32): void {
  const records = new StaticArray<v128>(blocks);
  for (let i = 0; i < blocks; i++) records[i] = v128.load(src + (usize(i) << 4));
  records.copyWithin(1, blocks >> 1);
  records.reverse();
  for (let i = 0; i < blocks; i++)
    v128.store(dst + (usize(i) << 4), records.at(i - blocks));
}
