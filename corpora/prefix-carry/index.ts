// One row per invocation. The caller handles any final partial vector.

export function pngGraySub(dst: usize, src: usize, blocks: u32): void {
  let previous = i8x16.splat(0);
  while (blocks--) {
    if (HAND) {
      const x0 = v128.load(src);
      const x1 = i8x16.add(x0, i8x16.shuffle(i8x16.splat(0), x0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30));
      const x2 = i8x16.add(x1, i8x16.shuffle(i8x16.splat(0), x1, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29));
      const x3 = i8x16.add(x2, i8x16.shuffle(i8x16.splat(0), x2, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27));
      const x4 = i8x16.add(x3, i8x16.shuffle(i8x16.splat(0), x3, 0, 0, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23));
      previous = i8x16.add(x4, i8x16.shuffle(previous, previous, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15));
    } else {
      const y0 = i8x16.add(v128.load(src), i8x16.shuffle(previous, i8x16.splat(0), 15, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16));
      const y1 = i8x16.add(y0, i8x16.shuffle(i8x16.splat(0), y0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30));
      const y2 = i8x16.add(y1, i8x16.shuffle(i8x16.splat(0), y1, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29));
      const y3 = i8x16.add(y2, i8x16.shuffle(i8x16.splat(0), y2, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27));
      const y4 = i8x16.add(y3, i8x16.shuffle(i8x16.splat(0), y3, 0, 0, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23));
      previous = y4;
    }
    v128.store(dst, previous);
    src += 16;
    dst += 16;
  }
}

export function pngRgbSub(dst: usize, src: usize, blocks: u32): void {
  let previous = i8x16.splat(0);
  while (blocks--) {
    if (HAND) {
      const x0 = v128.load(src);
      const x1 = i8x16.add(x0, i8x16.shuffle(i8x16.splat(0), x0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28));
      const x2 = i8x16.add(x1, i8x16.shuffle(i8x16.splat(0), x1, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25));
      const x3 = i8x16.add(x2, i8x16.shuffle(i8x16.splat(0), x2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19));
      previous = i8x16.add(x3, i8x16.shuffle(previous, previous, 13, 14, 15, 13, 14, 15, 13, 14, 15, 13, 14, 15, 13, 14, 15, 13));
    } else {
      const y0 = i8x16.add(v128.load(src), i8x16.shuffle(previous, i8x16.splat(0), 13, 14, 15, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16));
      const y1 = i8x16.add(y0, i8x16.shuffle(i8x16.splat(0), y0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28));
      const y2 = i8x16.add(y1, i8x16.shuffle(i8x16.splat(0), y1, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25));
      const y3 = i8x16.add(y2, i8x16.shuffle(i8x16.splat(0), y2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19));
      previous = y3;
    }
    v128.store(dst, previous);
    src += 16;
    dst += 16;
  }
}

export function pngRgbaSub(dst: usize, src: usize, blocks: u32): void {
  let previous = i8x16.splat(0);
  while (blocks--) {
    if (HAND) {
      const x0 = v128.load(src);
      const x1 = i8x16.add(x0, i8x16.shuffle(i8x16.splat(0), x0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27));
      const x2 = i8x16.add(x1, i8x16.shuffle(i8x16.splat(0), x1, 0, 0, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23));
      previous = i8x16.add(x2, i8x16.shuffle(previous, previous, 12, 13, 14, 15, 12, 13, 14, 15, 12, 13, 14, 15, 12, 13, 14, 15));
    } else {
      const y0 = i8x16.add(v128.load(src), i8x16.shuffle(previous, i8x16.splat(0), 12, 13, 14, 15, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16));
      const y1 = i8x16.add(y0, i8x16.shuffle(i8x16.splat(0), y0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27));
      const y2 = i8x16.add(y1, i8x16.shuffle(i8x16.splat(0), y1, 0, 0, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23));
      previous = y2;
    }
    v128.store(dst, previous);
    src += 16;
    dst += 16;
  }
}

export function pcmStereoDelta(dst: usize, src: usize, blocks: u32): void {
  let previous = i8x16.splat(0);
  while (blocks--) {
    if (HAND) {
      const x0 = v128.load(src);
      const x1 = i16x8.add(x0, i8x16.shuffle(i8x16.splat(0), x0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27));
      const x2 = i16x8.add(x1, i8x16.shuffle(i8x16.splat(0), x1, 0, 0, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23));
      previous = i16x8.add(x2, i8x16.shuffle(previous, previous, 12, 13, 14, 15, 12, 13, 14, 15, 12, 13, 14, 15, 12, 13, 14, 15));
    } else {
      const y0 = i16x8.add(v128.load(src), i8x16.shuffle(previous, i8x16.splat(0), 12, 13, 14, 15, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16));
      const y1 = i16x8.add(y0, i8x16.shuffle(i8x16.splat(0), y0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27));
      const y2 = i16x8.add(y1, i8x16.shuffle(i8x16.splat(0), y1, 0, 0, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23));
      previous = y2;
    }
    v128.store(dst, previous);
    src += 16;
    dst += 16;
  }
}

export function xorDelta(dst: usize, src: usize, blocks: u32): void {
  let previous = i8x16.splat(0);
  while (blocks--) {
    if (HAND) {
      const x0 = v128.load(src);
      const x1 = v128.xor(x0, i8x16.shuffle(i8x16.splat(0), x0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30));
      const x2 = v128.xor(x1, i8x16.shuffle(i8x16.splat(0), x1, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29));
      const x3 = v128.xor(x2, i8x16.shuffle(i8x16.splat(0), x2, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27));
      const x4 = v128.xor(x3, i8x16.shuffle(i8x16.splat(0), x3, 0, 0, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23));
      previous = v128.xor(x4, i8x16.shuffle(previous, previous, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15));
    } else {
      const y0 = v128.xor(v128.load(src), i8x16.shuffle(previous, i8x16.splat(0), 15, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16));
      const y1 = v128.xor(y0, i8x16.shuffle(i8x16.splat(0), y0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30));
      const y2 = v128.xor(y1, i8x16.shuffle(i8x16.splat(0), y1, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29));
      const y3 = v128.xor(y2, i8x16.shuffle(i8x16.splat(0), y2, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27));
      const y4 = v128.xor(y3, i8x16.shuffle(i8x16.splat(0), y3, 0, 0, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23));
      previous = y4;
    }
    v128.store(dst, previous);
    src += 16;
    dst += 16;
  }
}
