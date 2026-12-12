@inline function unshuffle(word: u64): u64 {
  const swap = (word ^ (word >> 16)) & 0x00000000ffff0000;
  return word ^ (swap << 16) ^ swap;
}

@inline function route(
  first: usize, second: usize, a: usize, b: usize, blocks: u32, oddFirst: bool,
): void {
  while (blocks--) {
    const al = unshuffle(oddFirst ? load<u64>(a, 16) : load<u64>(a));
    const ah = unshuffle(oddFirst ? load<u64>(a, 24) : load<u64>(a, 8));
    const bl = unshuffle(oddFirst ? load<u64>(b) : load<u64>(b, 16));
    const bh = unshuffle(oddFirst ? load<u64>(b, 8) : load<u64>(b, 24));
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
