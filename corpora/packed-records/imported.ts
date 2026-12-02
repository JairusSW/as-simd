import { fillRecords, writeReversed } from "./transfers";

export function reverseRecords(dst: usize, src: usize, blocks: i32): void {
  const records = new StaticArray<v128>(blocks);
  fillRecords(records, src, blocks);
  writeReversed(dst, records, blocks);
}
