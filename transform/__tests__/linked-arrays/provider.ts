export function create(n: i32): StaticArray<v128> {
  const data = new StaticArray<v128>(n);
  for (let i = 0; i < n; i++) data[i] = i64x2(i + 10, i + 1000);
  return data;
}

export function storeRecord(data: StaticArray<v128>, index: i32): void {
  data[index] = i64x2(81, 99);
}

export function readHigh(data: StaticArray<v128>, index: i32): u32 {
  return u32(load<u64>(changetype<usize>(data) + (usize(index) << 4), 8));
}
