@inline function fits(base: usize, bytes: u32): bool {
  return u64(base) + bytes <= (u64(memory.size()) << 16);
}

@inline function safeCopy(dst: usize, src: usize, blocks: u32): bool {
  if (blocks < 64 || blocks > 0x0fffffff) return false;
  const bytes = blocks << 4;
  return fits(dst, bytes) && fits(src, bytes) && (dst >= src || src - dst >= bytes);
}

export function copyBack(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  if (HAND && safeCopy(dst, src, blocks)) {
    memory.copy(dst, src, blocks << 4);
    return u32.MAX_VALUE;
  }
  while (blocks--) {
    const offset = usize(blocks) << 4;
    v128.store(dst + offset, v128.load(src + offset));
  }
  return blocks;
}

export function copyBackCount(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  if (HAND && safeCopy(dst, src, blocks)) {
    memory.copy(dst, src, blocks << 4);
    return 0;
  }
  while (blocks != 0) {
    --blocks;
    const offset = usize(blocks) << 4;
    v128.store(offset + dst, v128.load(offset + src));
  }
  return blocks;
}

export function copyBackEnds(dst: usize, src: usize, unused: usize, blocks: u32): usize {
  const bytes = blocks << 4;
  if (HAND && safeCopy(dst, src, blocks)) {
    memory.copy(dst, src, bytes);
    return dst;
  }
  let to: usize = dst + bytes, from: usize = src + bytes;
  while (blocks--) {
    to -= 16;
    from -= 16;
    v128.store(to, v128.load(from));
  }
  return to;
}

export function fillBack(dst: usize, unused: usize, value: usize, blocks: u32): u32 {
  if (HAND && blocks >= 64 && blocks <= 0x0fffffff && fits(dst, blocks << 4)) {
    memory.fill(dst, u8(value), blocks << 4);
    return u32.MAX_VALUE;
  }
  while (blocks--) {
    const offset = usize(blocks) << 4;
    v128.store(dst + offset, i8x16.splat(u8(value)));
  }
  return blocks;
}
