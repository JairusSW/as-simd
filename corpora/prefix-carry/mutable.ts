// The same reconstruction kernels using mutable accumulators and typed shuffles.
export function pngGraySub(dst: usize, src: usize, blocks: u32): void {
  const zero = v128.splat<i16>(0);
  let previous = zero;
  while (blocks--) {
    let x = v128.load(src);
    x = v128.add<u8>(x, v128.shuffle<u8>(previous, zero, 15, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16));
    x = v128.add<u8>(v128.shuffle<u8>(zero, x, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30), x);
    x = v128.add<u8>(x, v128.shuffle<u8>(zero, x, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29));
    x = v128.add<u8>(x, v128.shuffle<u8>(zero, x, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27));
    x = v128.add<u8>(x, v128.shuffle<u8>(zero, x, 0, 0, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23));
    previous = x;
    v128.store(dst, previous);
    src += 16;
    dst += 16;
  }
}

export function pngRgbSub(dst: usize, src: usize, blocks: u32): void {
  const zero = v128.splat<i16>(0);
  let previous = zero;
  while (blocks--) {
    let x: v128 = i8x16.add(v128.load(src), v128.shuffle<u8>(previous, zero, 13, 14, 15, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16));
    x = i8x16.add(v128.shuffle<u8>(zero, x, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28), x);
    x = i8x16.add(x, v128.shuffle<u8>(zero, x, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25));
    x = i8x16.add(x, v128.shuffle<u8>(zero, x, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19));
    previous = x;
    v128.store(dst, previous);
    src += 16;
    dst += 16;
  }
}

export function pngRgbaSub(dst: usize, src: usize, blocks: u32): void {
  const zero = v128.splat<i16>(0);
  let previous = zero;
  while (blocks--) {
    let x = v128.load(src);
    x = i8x16.add(x, i32x4.shuffle(previous, zero, 3, 4, 4, 4));
    x = i8x16.add(i32x4.shuffle(zero, x, 0, 4, 5, 6), x);
    x = i8x16.add(x, i32x4.shuffle(zero, x, 0, 0, 4, 5));
    previous = x;
    v128.store(dst, previous);
    src += 16;
    dst += 16;
  }
}

export function pcmStereoDelta(dst: usize, src: usize, blocks: u32): void {
  const zero = v128.splat<i16>(0);
  let previous = zero;
  while (blocks--) {
    let x: v128 = v128.add<i16>(v128.load(src), i32x4.shuffle(previous, zero, 3, 4, 4, 4));
    x = v128.add<i16>(i32x4.shuffle(zero, x, 0, 4, 5, 6), x);
    x = v128.add<i16>(x, i32x4.shuffle(zero, x, 0, 0, 4, 5));
    previous = x;
    v128.store(dst, previous);
    src += 16;
    dst += 16;
  }
}

export function xorDelta(dst: usize, src: usize, blocks: u32): void {
  const zero = v128.splat<i16>(0);
  let previous = zero;
  while (blocks--) {
    let x = v128.load(src);
    x = v128.xor(v128.shuffle<u8>(previous, zero, 15, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16), x);
    x = v128.xor(v128.shuffle<u8>(zero, x, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30), x);
    x = v128.xor(x, v128.shuffle<u8>(zero, x, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29));
    x = v128.xor(x, v128.shuffle<u8>(zero, x, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27));
    x = v128.xor(x, v128.shuffle<u8>(zero, x, 0, 0, 0, 0, 0, 0, 0, 0, 16, 17, 18, 19, 20, 21, 22, 23));
    previous = x;
    v128.store(dst, previous);
    src += 16;
    dst += 16;
  }
}
