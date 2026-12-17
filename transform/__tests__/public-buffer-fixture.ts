export const stride: i32 = 16;
const initialLow: i64 = 7;

function write(buffer: StaticArray<v128>, index: i32, lo: i64, hi: i64): void {
  buffer[index] = i64x2(lo, hi);
}

export function allocate(count: i32): StaticArray<v128> {
  const buffer = new StaticArray<v128>(count);
  if (count > 0) write(buffer, count - 1, initialLow, 13);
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

export function literal(which: bool): StaticArray<v128> {
  if (which) return [i64x2(55, 89), , i64x2(13, 21)];
  const other: StaticArray<v128> = [i64x2(8, 34)];
  return other;
}

export function longLiteral(): StaticArray<v128> {
  return [
    i64x2(1, 2), , , , , , , , , , , , , , , , i64x2(3, 5),
  ];
}

function record(ptr: usize, value: i32): v128 {
  store<i32>(ptr, load<i32>(ptr) * 10 + value);
  return i32x4.splat(value);
}
export function orderedLiteral(ptr: usize): StaticArray<v128> {
  return [record(ptr, 1), record(ptr, 2), record(ptr, 3)];
}

export function copied(buffer: StaticArray<v128>, begin: i32, end: i32): StaticArray<v128> {
  return buffer.slice<StaticArray<v128>>(begin, end);
}

export function staticCopy(buffer: StaticArray<v128>, begin: i32, end: i32): StaticArray<v128> {
  return StaticArray.slice(StaticArray.slice<v128>(buffer), begin, end);
}

export function staticLiteral(): StaticArray<v128> {
  return StaticArray.slice<v128>([i64x2(7, 11), i64x2(13, 17)], 1);
}

type VectorBuffer = StaticArray<v128>;

export function joined(left: VectorBuffer, right: VectorBuffer): VectorBuffer {
  return left.concat<VectorBuffer>(right);
}

export function joinedInferred(left: VectorBuffer, right: VectorBuffer): VectorBuffer {
  return left.concat(right);
}

export function joinedStatic(left: VectorBuffer, right: VectorBuffer): VectorBuffer {
  return StaticArray.concat(StaticArray.concat<v128>(left, right), right);
}

function markBuffer(trace: usize, digit: i32, value: VectorBuffer): VectorBuffer {
  store<i32>(trace, load<i32>(trace) * 10 + digit);
  return value;
}

export function joinedInOrder(trace: usize, left: VectorBuffer, right: VectorBuffer): VectorBuffer {
  return StaticArray.concat<v128>(markBuffer(trace, 1, left), markBuffer(trace, 2, right));
}
