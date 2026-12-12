// Handwritten baseline for the single-block SIMD ChaCha20 core.
function core(out: usize, input: usize, key: usize): void {
  const initial0 = i32x4(0x61707865, 0x3320646e, 0x79622d32, 0x6b206574);
  const initial1 = v128.load(key), initial2 = v128.load(key, 16), initial3 = v128.load(input);
  let a = initial0, b = initial1, c = initial2, d = initial3;
  for (let round = 0; round < 10; ++round) {
    a = i32x4.add(a, b); d = rotate16(v128.xor(d, a));
    c = i32x4.add(c, d); b = rotate12(v128.xor(b, c));
    a = i32x4.add(a, b); d = rotate8(v128.xor(d, a));
    c = i32x4.add(c, d); b = rotate7(v128.xor(b, c));
    b = i32x4.shuffle(b, b, 1, 2, 3, 0);
    c = i32x4.shuffle(c, c, 2, 3, 0, 1);
    d = i32x4.shuffle(d, d, 3, 0, 1, 2);
    a = i32x4.add(a, b); d = rotate16(v128.xor(d, a));
    c = i32x4.add(c, d); b = rotate12(v128.xor(b, c));
    a = i32x4.add(a, b); d = rotate8(v128.xor(d, a));
    c = i32x4.add(c, d); b = rotate7(v128.xor(b, c));
    b = i32x4.shuffle(b, b, 3, 0, 1, 2);
    c = i32x4.shuffle(c, c, 2, 3, 0, 1);
    d = i32x4.shuffle(d, d, 1, 2, 3, 0);
  }
  v128.store(out, i32x4.add(a, initial0));
  v128.store(out, i32x4.add(b, initial1), 16);
  v128.store(out, i32x4.add(c, initial2), 32);
  v128.store(out, i32x4.add(d, initial3), 48);
}

@inline function rotate16(x: v128): v128 {
  return i8x16.shuffle(x, x, 2,3,0,1, 6,7,4,5, 10,11,8,9, 14,15,12,13);
}
@inline function rotate8(x: v128): v128 {
  return i8x16.shuffle(x, x, 3,0,1,2, 7,4,5,6, 11,8,9,10, 15,12,13,14);
}
@inline function rotate12(x: v128): v128 {
  return v128.or(i32x4.shl(x, 12), i32x4.shr_u(x, 20));
}
@inline function rotate7(x: v128): v128 {
  return v128.or(i32x4.shl(x, 7), i32x4.shr_u(x, 25));
}
