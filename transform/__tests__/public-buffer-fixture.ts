function write(buffer: StaticArray<v128>, index: i32, lo: i64, hi: i64): void {
  buffer[index] = i64x2(lo, hi);
}

export function allocate(count: i32): StaticArray<v128> {
  const buffer = new StaticArray<v128>(count);
  if (count > 0) write(buffer, count - 1, 7, 13);
  return buffer;
}

export function read(buffer: StaticArray<v128>, index: i32): i64 {
  return i64x2.extract_lane(buffer[index], 1);
}

export function update(buffer: StaticArray<v128>, index: i32): void {
  write(buffer, index, 21, 34);
}

export function identity(buffer: StaticArray<v128>): StaticArray<v128> {
  return buffer;
}
