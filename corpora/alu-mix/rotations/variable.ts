// Runtime-configurable versions of the rotate mixer, hash rounds and
// permutation. All lanes share the count, as required by Wasm SIMD shifts.
@inline function left(x: v128, count: i32): v128 {
  return v128.or(i64x2.shl(x, count), i64x2.shr_u(x, 64 - count));
}

@inline function right(x: v128, count: i32): v128 {
  return v128.or(i64x2.shr_u(x, count), i64x2.shl(x, 64 - count));
}

@inline function vectorRound(acc: v128, x: v128, count: i32): v128 {
  const product = i64x2.mul(x, i64x2.splat(0xc2b2ae3d27d4eb4f));
  return i64x2.mul(left(i64x2.add(acc, product), count), i64x2.splat(0x9e3779b185ebca87));
}

@inline function vector<T>(x: v128, first: i32, second: i32): v128 {
  if (isBoolean<T>()) return vectorRound(vectorRound(i64x2.splat(0x27d4eb2f165667c5), x, first), x, first);
  if (isInteger<T>()) return v128.xor(right(v128.xor(left(x, first), i64x2.splat(0xe7037ed1a0b428db)), second),
    i64x2.splat(0xa0761d6478bd642f));
  x = v128.xor(x, v128.xor(left(x, first), right(x, second)));
  x = i64x2.mul(x, i64x2.splat(0x9fb21c651e98df25));
  x = v128.xor(x, i64x2.shr_u(x, 28));
  x = i64x2.mul(x, i64x2.splat(0x9fb21c651e98df25));
  return v128.xor(x, i64x2.shr_u(x, 28));
}

@inline function wordRound(acc: u64, x: u64, count: u64): u64 {
  return rotl<u64>(acc + x * 0xc2b2ae3d27d4eb4f, count) * 0x9e3779b185ebca87;
}

@inline function word<T>(x: u64, first: u64, second: u64): u64 {
  if (isBoolean<T>()) return wordRound(wordRound(0x27d4eb2f165667c5, x, first), x, first);
  if (isInteger<T>()) return rotr<u64>(rotl<u64>(x, first) ^ 0xe7037ed1a0b428db, second) ^ 0xa0761d6478bd642f;
  x ^= rotl<u64>(x, first) ^ rotr<u64>(x, second);
  x *= 0x9fb21c651e98df25;
  x ^= x >> 28;
  x *= 0x9fb21c651e98df25;
  return x ^ (x >> 28);
}

@inline function gp<T>(dst: usize, src: usize, first: i32, second: i32): void {
  const lo = word<T>(load<u64>(src), u64(first), u64(second));
  const hi = word<T>(load<u64>(src, 8), u64(first), u64(second));
  store<u64>(dst, hi, 8);
  store<u64>(dst, lo);
}

@inline function run<T>(dst: usize, src: usize, blocks: u32, first: i32, second: i32): void {
  if (AS_SIMD_VARIABLE_HAND) {
    while (blocks >= 4) {
      gp<T>(dst, src, first, second);
      v128.store(dst + 16, vector<T>(v128.load(src + 16), first, second));
      gp<T>(dst + 32, src + 32, first, second);
      v128.store(dst + 48, vector<T>(v128.load(src + 48), first, second));
      dst += 64;
      src += 64;
      blocks -= 4;
    }
  }
  while (blocks--) {
    v128.store(dst, vector<T>(v128.load(src), first, second));
    dst += 16;
    src += 16;
  }
}

export function rotateMix(dst: usize, src: usize, distance: i32, blocks: u32): void {
  run<f32>(dst, src, blocks, distance ^ 15, distance ^ 19);
}

export function hashRounds(dst: usize, src: usize, distance: i32, blocks: u32): void {
  run<bool>(dst, src, blocks, distance ^ 31, 0);
}

export function rotateScramble(dst: usize, src: usize, distance: i32, blocks: u32): void {
  run<i32>(dst, src, blocks, distance ^ 7, distance ^ 21);
}
