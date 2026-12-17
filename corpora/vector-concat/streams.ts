type VectorBuffer = StaticArray<v128>;

@inline function capture(src: usize, count: i32): VectorBuffer {
  const values = new StaticArray<v128>(count);
  for (let i = 0; i < count; i++) values[i] = v128.load(src + (usize(i) << 4));
  return values;
}

@inline function flush(dst: usize, values: VectorBuffer): void {
  for (let i = 0; i < values.length; i++) v128.store(dst + (usize(i) << 4), values[i]);
}

export function joinPair(dst: usize, a: usize, b: usize, count: i32): void {
  const middle = count >>> 1;
  const left = capture(a, middle), right = capture(b, count - middle);
  flush(dst, left.concat<VectorBuffer>(right));
}

export function joinThree(dst: usize, a: usize, b: usize, count: i32): void {
  const first = count / 3;
  const front = capture(a, first);
  const middle = capture(b, first);
  const back = capture(a + (usize(first) << 4), count - first * 2);
  flush(dst, StaticArray.concat(StaticArray.concat(front, middle), back));
}

export function joinSlice(dst: usize, a: usize, b: usize, count: i32): void {
  const middle = count >>> 1;
  const left = capture(a, count), right = capture(b, count - middle);
  flush(dst, left.slice<VectorBuffer>(0, middle).concat(right));
}
