export function openByteMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const bound = i8x16.splat(95);
  while (blocks--) {
    const lo = u32(i8x16.bitmask(i8x16.gt_u(v128.load(src), bound)));
    const hi = u32(i8x16.bitmask(i8x16.gt_u(v128.load32_zero(src, 16), bound)));
    const bits = lo | hi << 16;
    const a = bits, b = bits >> 1, c = bits >> 2, d = bits >> 3, e = bits >> 4;
    store<u16>(dst, u16(c & ((a | d) & (b | (d & e)))));
    dst += 2;
    src += 16;
  }
}

export function closeChannelMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const bound = i8x16.splat(-56);
  while (blocks--) {
    const lo = u32(i8x16.bitmask(i8x16.gt_u(v128.load(src), bound)));
    const hi = u32(i8x16.bitmask(i8x16.gt_u(v128.load(src, 16), bound)));
    const bits = lo | hi << 16;
    const a = bits, b = bits >> 4, c = bits >> 8, d = bits >> 12, e = bits >> 16;
    store<u16>(dst, u16(c | ((a & d) | (b & (d | e)))));
    dst += 2;
    src += 16;
  }
}

export function openHeightMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const bound = i16x8.splat(-17);
  while (blocks--) {
    const lo = i16x8.le_s(v128.load(src), bound);
    const hi = i16x8.le_s(v128.load64_zero(src, 16), bound);
    const bits = u32(i8x16.bitmask(i8x16.narrow_i16x8_s(lo, hi)));
    const a = bits, b = bits >> 1, c = bits >> 2, d = bits >> 3, e = bits >> 4;
    store<u16>(dst, u16((c | ((a & d) | (b & (d | e)))) & 255));
    dst += 2;
    src += 16;
  }
}

export function darkNeighborhoodMask(dst: usize, src: usize, unused: usize, blocks: u32): void {
  const bound = i8x16.splat(32);
  while (blocks--) {
    const lo = u32(i8x16.bitmask(i8x16.lt_u(v128.load(src), bound)));
    const hi = u32(i8x16.bitmask(i8x16.lt_u(v128.load16_splat(src, 16), bound)));
    const bits = lo | hi << 16;
    store<u16>(dst, u16(bits & (bits >> 1) & (bits >> 2)));
    dst += 2;
    src += 16;
  }
}
