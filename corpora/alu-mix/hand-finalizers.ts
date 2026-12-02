@inline function word(x: u64, murmur: bool): u64 {
  x ^= x >> 33;
  x *= murmur ? 0xff51afd7ed558ccd : 0xc2b2ae3d27d4eb4f;
  x ^= x >> (murmur ? 33 : 29);
  x *= murmur ? 0xc4ceb9fe1a85ec53 : 0x165667b19e3779f9;
  return x ^ (x >> (murmur ? 33 : 32));
}

@inline function block(dst: usize, src: usize, murmur: bool): void {
  const low = word(load<u64>(src), murmur);
  const high = word(load<u64>(src, 8), murmur);
  store<u64>(dst, high, 8);
  store<u64>(dst, low);
}

@inline function run(dst: usize, src: usize, count: u32, murmur: bool): void {
  while (count >= 4) {
    block(dst, src, murmur);
    block(dst + 16, src + 16, murmur);
    block(dst + 32, src + 32, murmur);
    block(dst + 48, src + 48, murmur);
    dst += 64;
    src += 64;
    count -= 4;
  }
  while (count--) {
    block(dst, src, murmur);
    dst += 16;
    src += 16;
  }
}

export function murmurFinalizer(dst: usize, src: usize, unused: usize, n: u32): void {
  run(dst, src, n, true);
}
export function xxhFinalizer(dst: usize, src: usize, unused: usize, n: u32): void {
  run(dst, src, n, false);
}
