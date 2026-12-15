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
