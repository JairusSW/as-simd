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
