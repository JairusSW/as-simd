import { copyCursor, copyIndexed, copyRemaining } from "./forward";

@inline function cachedPrefix(dst: usize, src: usize, blocks: u32): bool {
  if (blocks < 64 || blocks > 0x0fffffff) return false;
  const bytes = usize(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  if (u64(dst) + bytes > limit || u64(src) + bytes > limit) return false;
  const gap = dst - src;
  if (dst <= src || gap >= bytes) {
    memory.copy(dst, src, bytes);
    return true;
  }
  if (gap < 16) return false;
  // Reuse a prefix near 16 KiB and keep every full tile in phase.
  let tile = gap;
  while (tile < 16384) tile <<= 1;
  let written: usize = 0;
  while (written < bytes) {
    const count = min(bytes - written, min(tile, gap + written));
    memory.copy(dst + written, src, count);
    written += count;
  }
  return true;
}

export function repeatCursor(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  if (HAND && cachedPrefix(dst, src, blocks)) return u32.MAX_VALUE;
  return copyCursor(dst, src, blocks);
}

export function repeatIndexed(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  if (HAND && cachedPrefix(dst, src, blocks)) return blocks;
  return copyIndexed(dst, src, 0, blocks);
}

export function repeatRemaining(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  if (HAND && cachedPrefix(dst, src, blocks)) return blocks << 4;
  return copyRemaining(dst, src, 0, blocks << 4);
}
