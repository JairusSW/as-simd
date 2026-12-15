// Red and blue exchange, alpha relocation, and four stereo byte frames.
// Each result word is a permutation of the same source word.

@inline
function gatherBytes(x: u64): u64 {
  x &= 0x00ff00ff00ff00ff;
  x = (x | (x >> 8)) & 0x0000ffff0000ffff;
  return (x | (x >> 16)) & 0xffffffff;
}

@inline
function permuteHand(x: u64, kind: u32): u64 {
  if (kind == 0) {
    const changed = (x ^ (x >> 16)) & 0x000000ff000000ff;
    return x ^ changed ^ (changed << 16);
  }
  if (kind == 1)
    return ((x >> 8) & 0x00ffffff00ffffff) | ((x & 0x000000ff000000ff) << 24);
  return gatherBytes(x) | (gatherBytes(x >> 8) << 32);
}

@inline
function handVector(dst: usize, src: usize, offset: usize, kind: u32): void {
  const lo = load<u64>(src + offset);
  const hi = load<u64>(src + offset, 8);
  store<u64>(dst + offset, permuteHand(hi, kind), 8);
  store<u64>(dst + offset, permuteHand(lo, kind));
}

function handStream(dst: usize, src: usize, blocks: u32, kind: u32): void {
  const span = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  if (u64(src) + span <= limit && u64(dst) + span <= limit &&
      (dst <= src || u64(dst - src) >= span)) {
    while (blocks >= 8) {
      handVector(dst, src, 0, kind);
      handVector(dst, src, 16, kind);
      handVector(dst, src, 32, kind);
      handVector(dst, src, 48, kind);
      handVector(dst, src, 64, kind);
      handVector(dst, src, 80, kind);
      handVector(dst, src, 96, kind);
      handVector(dst, src, 112, kind);
      dst += 128;
      src += 128;
      blocks -= 8;
    }
  }
  while (blocks--) {
    handVector(dst, src, 0, kind);
    dst += 16;
    src += 16;
  }
}

export function swapRedBlue(dst: usize, src: usize, unused: usize, blocks: u32): void {
  if (PERMUTE_HAND) { handStream(dst, src, blocks, 0); return; }
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i8x16.shuffle(x, x, 2, 1, 0, 3, 6, 5, 4, 7, 10, 9, 8, 11, 14, 13, 12, 15));
    dst += 16;
    src += 16;
  }
}

export function moveAlphaToEnd(dst: usize, src: usize, unused: usize, blocks: u32): void {
  if (PERMUTE_HAND) { handStream(dst, src, blocks, 1); return; }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const x = v128.load(src + offset);
    v128.store(dst + offset, i8x16.shuffle(x, x, 1, 2, 3, 0, 5, 6, 7, 4, 9, 10, 11, 8, 13, 14, 15, 12));
  }
}

export function separateStereoBytes(dst: usize, src: usize, unused: usize, blocks: u32): void {
  if (PERMUTE_HAND) { handStream(dst, src, blocks, 2); return; }
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i8x16.shuffle(x, x, 0, 2, 4, 6, 1, 3, 5, 7, 8, 10, 12, 14, 9, 11, 13, 15));
    dst += 16;
    src += 16;
  }
}
