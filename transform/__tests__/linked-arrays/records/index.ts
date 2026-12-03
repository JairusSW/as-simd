export function lanes(lo: i64, hi: i64): StaticArray<v128> {
  const records = new StaticArray<v128>(2);
  records[0] = i64x2(lo,hi);
  records[1] = i64x2(hi,lo);
  return records;
}
