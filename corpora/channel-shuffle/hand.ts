@inline function spread(value: u32): u64 {
  const pairs = (u64(value) | (u64(value) << 16)) & 0x0000ffff0000ffff;
  return (pairs | (pairs << 8)) & 0x00ff00ff00ff00ff;
}

@inline function gather(value: u64): u32 {
  const bytes = value & 0x00ff00ff00ff00ff;
  const pairs = (bytes | (bytes >> 8)) & 0x0000ffff0000ffff;
  return u32(pairs | (pairs >> 16));
}

@inline function pair(value: u64): u64 {
  return (value & 255) | ((value >> 24) & 0xff00);
}

@inline function write(dst: usize, lo: u64, hi: u64): void {
  store<u64>(dst, hi, 8);
  store<u64>(dst, lo);
}

@inline function interleave(dst: usize, a: usize, b: usize, blocks: u32, offset: usize): void {
  while (blocks--) {
    // Read both vector halves in the source order, including the unused halves.
    const al = load<u64>(a), ah = load<u64>(a, 8);
    const bl = load<u64>(b), bh = load<u64>(b, 8);
    const left = offset == 0 ? al : ah, right = offset == 0 ? bl : bh;
    write(dst, spread(u32(left)) | (spread(u32(right)) << 8),
      spread(u32(left >> 32)) | (spread(u32(right >> 32)) << 8));
    dst += 16; a += 16; b += 16;
  }
}

export function interleaveLow(dst: usize, a: usize, b: usize, blocks: u32): void {
  interleave(dst, a, b, blocks, 0);
}

export function interleaveHigh(dst: usize, a: usize, b: usize, blocks: u32): void {
  interleave(dst, a, b, blocks, 8);
}

export function extractStereoRight(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const al = load<u64>(a), ah = load<u64>(a, 8);
    const bl = load<u64>(b), bh = load<u64>(b, 8);
    write(dst, u64(gather(al >> 8)) | (u64(gather(ah >> 8)) << 32),
      u64(gather(bl >> 8)) | (u64(gather(bh >> 8)) << 32));
    dst += 16; a += 16; b += 16;
  }
}

export function splitRedGreen(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const al = load<u64>(a), ah = load<u64>(a, 8);
    const bl = load<u64>(b), bh = load<u64>(b, 8);
    write(dst, pair(al) | (pair(ah) << 16) | (pair(bl) << 32) | (pair(bh) << 48),
      pair(al >> 8) | (pair(ah >> 8) << 16) | (pair(bl >> 8) << 32) | (pair(bh >> 8) << 48));
    dst += 16; a += 16; b += 16;
  }
}
