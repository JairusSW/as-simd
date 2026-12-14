@inline function audioMean(x: v128, y: v128, bias: v128): v128 {
  const a = v128.xor(x, bias), b = v128.xor(y, bias);
  const even = i8x16.shuffle(a, b, 0, 1, 4, 5, 8, 9, 12, 13, 16, 17, 20, 21, 24, 25, 28, 29);
  const odd = i8x16.shuffle(a, b, 2, 3, 6, 7, 10, 11, 14, 15, 18, 19, 22, 23, 26, 27, 30, 31);
  return v128.xor(i16x8.avgr_u(even, odd), bias);
}

@inline function highBytes(a: v128, b: v128): v128 {
  return i8x16.shuffle(a, b, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31);
}

@inline function map(dst: usize, first: usize, second: usize, blocks: u32, kind: i32): void {
  while (blocks--) {
    const a = v128.load(first), b = v128.load(second);
    let result: v128;
    if (kind == 0)
      result = i8x16.shuffle(a, b, 2, 3, 6, 7, 10, 11, 14, 15, 18, 19, 22, 23, 26, 27, 30, 31);
    else if (kind == 1) result = i8x16.shr_u(highBytes(a, b), 1);
    else if (kind == 2) result = i8x16.max_s(highBytes(a, b), i8x16.splat(0));
    else result = audioMean(a, b, i16x8.splat(kind == 3 ? -32768 : 32767));
    v128.store(dst, result);
    dst += 16;
    first += 16;
    second += 16;
  }
}

export function pcmShift16(dst: usize, first: usize, second: usize, blocks: u32): void {
  map(dst, first, second, blocks, 0);
}
export function luma16To8(dst: usize, first: usize, second: usize, blocks: u32): void {
  map(dst, first, second, blocks, 1);
}
export function pcmEnvelope(dst: usize, first: usize, second: usize, blocks: u32): void {
  map(dst, first, second, blocks, 2);
}
export function stereoRound(dst: usize, first: usize, second: usize, blocks: u32): void {
  map(dst, first, second, blocks, 3);
}
export function stereoFloor(dst: usize, first: usize, second: usize, blocks: u32): void {
  map(dst, first, second, blocks, 4);
}
