export function changingBytes(dst: usize, blocks: u32): u32 {
  while (blocks--) {
    v128.store(dst, i8x16.splat(u8(blocks)));
    dst += 16;
  }
  return blocks;
}

export function changingPixels(dst: usize, blocks: u32): u32 {
  while (blocks--) {
    v128.store(dst + (usize(blocks) << 4), i32x4.splat(blocks));
  }
  return blocks;
}
