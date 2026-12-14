const byteRotations = isDefined(AS_SIMD_BYTE_ROTATIONS);

@inline function left(x: v128, distance: i32): v128 {
  if (byteRotations) return i8x16.shuffle(x, x, 5, 6, 7, 0, 1, 2, 3, 4, 13, 14, 15, 8, 9, 10, 11, 12);
  return v128.or(i64x2.shl(x, distance), i64x2.shr_u(x, 64 - distance));
}

@inline function right(x: v128, distance: i32): v128 {
  if (byteRotations) return i8x16.shuffle(x, x, 2, 3, 4, 5, 6, 7, 0, 1, 10, 11, 12, 13, 14, 15, 8, 9);
  return v128.xor(i64x2.shr_u(x, distance), i64x2.shl(x, 64 - distance));
}

@inline function mix(x: v128): v128 {
  x = v128.xor(x, v128.xor(left(x, 15), right(x, 19)));
  x = i64x2.mul(x, i64x2.splat(0x9fb21c651e98df25));
  x = v128.xor(x, i64x2.shr_u(x, 28));
  x = i64x2.mul(x, i64x2.splat(0x9fb21c651e98df25));
  return v128.xor(x, i64x2.shr_u(x, 28));
}

@inline function round(acc: v128, input: v128): v128 {
  const product = i64x2.mul(input, i64x2.splat(0xc2b2ae3d27d4eb4f));
  return i64x2.mul(left(i64x2.add(acc, product), 31), i64x2.splat(0x9e3779b185ebca87));
}

@inline function scramble(x: v128): v128 {
  return v128.xor(right(v128.xor(left(x, 7), i64x2.splat(0xe7037ed1a0b428db)), 21),
    i64x2.splat(0xa0761d6478bd642f));
}

export function rotateMix(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, mix(v128.load(src)));
    src += 16;
    dst += 16;
  }
}

export function hashRounds(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, round(round(i64x2.splat(0x27d4eb2f165667c5), x), x));
    src += 16;
    dst += 16;
  }
}

export function rotateScramble(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, scramble(v128.load(src)));
    src += 16;
    dst += 16;
  }
}
