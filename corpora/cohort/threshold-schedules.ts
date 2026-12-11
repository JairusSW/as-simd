declare const GP_BLOCKS: i32;

@inline function thresholdWord(x: u64): u64 {
  const low = x & 0x7f7f7f7f7f7f7f7f;
  // 95 + 32 stops at 127. A larger low part carries into the guard bit.
  const flags = (x | (low + 0x2020202020202020)) & 0x8080808080808080;
  return (flags << 1) - (flags >> 7);
}

@inline function thresholdPair(dst: usize, src: usize, offset: usize, gp: bool): void {
  if (gp) {
    const lo = thresholdWord(load<u64>(src + offset));
    const hi = thresholdWord(load<u64>(src + offset, 8));
    store<u64>(dst + offset, lo);
    store<u64>(dst + offset, hi, 8);
  } else {
    v128.store(dst + offset, i8x16.gt_u(v128.load(src + offset), i8x16.splat(95)));
  }
}

@inline function thresholdGroups(dst: usize, src: usize, blocks: u32, packed: bool): void {
  while (blocks >= 4) {
    thresholdPair(dst, src, 0, packed);
    thresholdPair(dst, src, 16, packed && GP_BLOCKS == 4);
    thresholdPair(dst, src, 32, packed);
    thresholdPair(dst, src, 48, packed && GP_BLOCKS == 4);
    src += 64;
    dst += 64;
    blocks -= 4;
  }
  while (blocks--) {
    thresholdPair(dst, src, 0, false);
    src += 16;
    dst += 16;
  }
}

export function thresholdImage(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const bytes = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  // A split store can expose its first eight bytes on a fault. Keep the
  // original SIMD store on spans where either address can trap or wrap.
  if (GP_BLOCKS != 0 && u64(src) + bytes <= limit && u64(dst) + bytes <= limit)
    thresholdGroups(dst, src, blocks, true);
  else
    thresholdGroups(dst, src, blocks, false);
}
