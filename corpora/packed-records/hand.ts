// Keep each record as two consecutive words. Both loops snapshot a complete
// record before storing so unaligned and overlapping spans are supported.
export function reverseRecords(dst: usize, src: usize, blocks: i32): void {
  if (u32(blocks) > 0x07ffffff) throw new RangeError("Invalid length");
  const tmp = new StaticArray<u64>(blocks << 1);
  const base = changetype<usize>(tmp);
  for (let i = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    const lo = load<u64>(src + offset);
    const hi = load<u64>(src + offset, 8);
    store<u64>(base + offset, lo);
    store<u64>(base + offset, hi, 8);
  }
  for (let i = 0; i < blocks; i++) {
    const p = base + (usize(blocks - i - 1) << 4);
    const lo = load<u64>(p);
    const hi = load<u64>(p, 8);
    const out = dst + (usize(i) << 4);
    store<u64>(out, hi, 8);
    store<u64>(out, lo);
  }
}
