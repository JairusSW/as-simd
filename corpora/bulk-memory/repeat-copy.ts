import { copyCursor, copyIndexed, copyRemaining } from "./forward";

@inline function stagedCopy(dst: usize, src: usize, bytes: usize): void {
  const end = bytes & ~usize(127);
  let i: usize = 0;
  while (i < end) {
    const a = v128.load(src + i, 0, 1);
    const b = v128.load(src + i, 16, 1);
    const c = v128.load(src + i, 32, 1);
    const d = v128.load(src + i, 48, 1);
    const e = v128.load(src + i, 64, 1);
    const f = v128.load(src + i, 80, 1);
    const g = v128.load(src + i, 96, 1);
    const h = v128.load(src + i, 112, 1);
    v128.store(dst + i, a, 0, 1);
    v128.store(dst + i, b, 16, 1);
    v128.store(dst + i, c, 32, 1);
    v128.store(dst + i, d, 48, 1);
    v128.store(dst + i, e, 64, 1);
    v128.store(dst + i, f, 80, 1);
    v128.store(dst + i, g, 96, 1);
    v128.store(dst + i, h, 112, 1);
    i += 128;
  }
  memory.copy(dst + i, src + i, bytes - i);
}

@inline function cachedPrefix(dst: usize, src: usize, blocks: u32): bool {
  if (blocks < 64 || blocks > 0x0fffffff) return false;
  const bytes = usize(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  if (u64(dst) + bytes > limit || u64(src) + bytes > limit) return false;
  const gap = dst - src;
  if (dst <= src || gap >= bytes) {
    if (HAND == 2 && bytes >= 262144) {
      if (dst != src) stagedCopy(dst, src, bytes);
    } else {
      memory.copy(dst, src, bytes);
    }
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
