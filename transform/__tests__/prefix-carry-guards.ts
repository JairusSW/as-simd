export function readSeed(dst: usize, src: usize, carry: usize): void {
  const previous = v128.load(carry);
  const start = i8x16.add(v128.load(src), i8x16.shuffle(previous, i8x16.splat(0),
    12, 13, 14, 15, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16));
  const pairs = i8x16.add(start, i8x16.shuffle(i8x16.splat(0), start,
    0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27));
  const complete = i8x16.add(pairs, i8x16.shuffle(i8x16.splat(0), pairs,
    0, 0, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23));
  v128.store(dst, complete);
  v128.store(dst, start, 16);
}

export function wrongShift(dst: usize, src: usize, carry: usize): void {
  const previous = v128.load(carry);
  const start = i8x16.add(v128.load(src), i8x16.shuffle(previous, i8x16.splat(0),
    12, 13, 14, 15, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16));
  const pairs = i8x16.add(start, i8x16.shuffle(i8x16.splat(0), start,
    0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27));
  const different = i8x16.add(pairs, i8x16.shuffle(i8x16.splat(0), pairs,
    0, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24));
  v128.store(dst, different);
}

export function accumulatorIsCarry(dst: usize, src: usize, carry: usize): void {
  const zero = i32x4.splat(0);
  let value = v128.load(carry);
  value = i32x4.add(v128.load(src), i32x4.shuffle(value, zero, 3, 4, 4, 4));
  value = i32x4.add(value, i32x4.shuffle(zero, value, 0, 4, 5, 6));
  value = i32x4.add(value, i32x4.shuffle(zero, value, 0, 0, 4, 5));
  v128.store(dst, value);
}

export function liveCarry(dst: usize, src: usize, blocks: u32): i32 {
  const zero = i8x16.splat(0);
  let previous = zero;
  while (blocks--) {
    let lanes = v128.load(src);
    lanes = i32x4.add(lanes, i32x4.shuffle(previous, zero, 3, 4, 4, 4));
    lanes = i32x4.add(lanes, i32x4.shuffle(zero, lanes, 0, 4, 5, 6));
    lanes = i32x4.add(lanes, i32x4.shuffle(zero, lanes, 0, 0, 4, 5));
    previous = lanes;
    v128.store(dst, previous);
    src += 16;
    dst += 16;
  }
  return i32x4.extract_lane(previous, 3);
}

export function permutedCarry(dst: usize, src: usize, blocks: u32): void {
  const zero = i8x16.splat(0);
  let previous = zero;
  while (blocks--) {
    let lanes = v128.load(src);
    lanes = i32x4.add(lanes, i32x4.shuffle(zero, lanes, 0, 4, 5, 6));
    lanes = i32x4.add(lanes, i32x4.shuffle(zero, lanes, 0, 0, 4, 5));
    previous = i32x4.add(lanes, i32x4.shuffle(previous, previous, 3, 2, 3, 3));
    v128.store(dst, previous);
    src += 16;
    dst += 16;
  }
}
