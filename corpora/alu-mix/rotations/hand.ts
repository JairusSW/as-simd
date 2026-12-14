const byteRotations = isDefined(AS_SIMD_BYTE_ROTATIONS);

@inline function mix(x: u64): u64 {
  x ^= rotl<u64>(x, byteRotations ? 24 : 15) ^ rotr<u64>(x, byteRotations ? 16 : 19);
  x *= 0x9fb21c651e98df25;
  x ^= x >> 28;
  x *= 0x9fb21c651e98df25;
  return x ^ (x >> 28);
}

@inline function round(acc: u64, input: u64): u64 {
  return rotl<u64>(acc + input * 0xc2b2ae3d27d4eb4f, byteRotations ? 24 : 31) * 0x9e3779b185ebca87;
}

@inline function operation(x: u64, kind: i32): u64 {
  if (kind == 0) return mix(x);
  if (kind == 1) return round(round(0x27d4eb2f165667c5, x), x);
  return rotr<u64>(rotl<u64>(x, byteRotations ? 24 : 7) ^ 0xe7037ed1a0b428db,
    byteRotations ? 16 : 21) ^ 0xa0761d6478bd642f;
}

@inline function block(dst: usize, src: usize, kind: i32): void {
  const x = load<u64>(src);
  const y = load<u64>(src, 8);
  store<u64>(dst, operation(y, kind), 8);
  store<u64>(dst, operation(x, kind));
}

@inline function loop(dst: usize, src: usize, blocks: u32, kind: i32): void {
  while (blocks >= 4) {
    block(dst, src, kind);
    block(dst + 16, src + 16, kind);
    block(dst + 32, src + 32, kind);
    block(dst + 48, src + 48, kind);
    dst += 64;
    src += 64;
    blocks -= 4;
  }
  while (blocks--) {
    block(dst, src, kind);
    src += 16;
    dst += 16;
  }
}

export function rotateMix(dst: usize, src: usize, unused: usize, blocks: u32): void {
  loop(dst, src, blocks, 0);
}
export function hashRounds(dst: usize, src: usize, unused: usize, blocks: u32): void {
  loop(dst, src, blocks, 1);
}
export function rotateScramble(dst: usize, src: usize, unused: usize, blocks: u32): void {
  loop(dst, src, blocks, 2);
}
