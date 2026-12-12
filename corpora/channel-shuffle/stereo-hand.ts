@inline function unshuffle(word: u64): u64 {
  let swap = (word ^ (word >> 8)) & 0x0000ff000000ff00;
  word ^= swap ^ (swap << 8);
  swap = (word ^ (word >> 16)) & 0x00000000ffff0000;
  return word ^ (swap << 16) ^ swap;
}

@inline function route(
  first: usize, second: usize, a: usize, b: usize, blocks: u32, oddFirst: bool,
): void {
  while (blocks--) {
    const al = unshuffle(load<u64>(a)), ah = unshuffle(load<u64>(a, 8));
    const bl = unshuffle(load<u64>(b)), bh = unshuffle(load<u64>(b, 8));
    const evenLo = u64(u32(al)) | (ah << 32), evenHi = u64(u32(bl)) | (bh << 32);
    const oddLo = (al >> 32) | (ah & 0xffffffff00000000);
    const oddHi = (bl >> 32) | (bh & 0xffffffff00000000);
    store<u64>(first, oddFirst ? oddHi : evenHi, 8);
    store<u64>(first, oddFirst ? oddLo : evenLo);
    store<u64>(second, oddFirst ? evenHi : oddHi, 8);
    store<u64>(second, oddFirst ? evenLo : oddLo);
    first += 16; second += 16; a += 16; b += 16;
  }
}

export function splitStereo(left: usize, right: usize, a: usize, b: usize, blocks: u32): void {
  route(left, right, a, b, blocks, false);
}

export function splitStereoRightFirst(left: usize, right: usize, a: usize, b: usize, blocks: u32): void {
  route(right, left, a, b, blocks, true);
}
