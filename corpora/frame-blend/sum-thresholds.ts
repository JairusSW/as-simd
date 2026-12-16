// Packed masks for foreground segmentation after an unsigned frame blend.
export function lumaMidpoint(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i);
    const y = v128.load(b + 16 * i);
    store<u16>(dst + 2 * i, u16(i8x16.bitmask(i8x16.ge_u(i8x16.avgr_u(x, y), i8x16.splat(-128)))));
  }
}

export function lumaHighlights(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i);
    const y = v128.load(b + 16 * i);
    store<u16>(dst + 2 * i, u16(i8x16.bitmask(i8x16.lt_u(i8x16.splat(-56), i8x16.avgr_u(x, y)))));
  }
}

export function depthShadows(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i);
    const y = v128.load(b + 16 * i);
    store<u16>(dst + 2 * i, u16(i16x8.bitmask(i16x8.lt_u(i16x8.avgr_u(x, y), i16x8.splat(12288)))));
  }
}

export function activeOverlay(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i);
    const y = v128.load(b + 16 * i);
    store<u16>(dst + 2 * i, u16(i8x16.bitmask(i8x16.gt_u(i8x16.add_sat_u(x, y), i8x16.splat(0)))));
  }
}

export function lumaResidual(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i);
    const y = v128.load(b + 16 * i);
    store<u16>(dst + 2 * i, u16(i8x16.bitmask(i8x16.le_u(i8x16.sub_sat_u(x, y), i8x16.splat(23)))));
  }
}

// One activity count per PCM block, which a caller can retain or reduce.
export function pcmMixActivity(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i);
    const y = v128.load(b + 16 * i);
    store<u16>(dst + 2 * i, u16(popcnt(i16x8.bitmask(i16x8.gt_s(i16x8.add_sat_s(x, y), i16x8.splat(8191))))));
  }
}

export function pcmResidualNegative(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i);
    const y = v128.load(b + 16 * i);
    store<u16>(dst + 2 * i, u16(i16x8.bitmask(i16x8.lt_s(i16x8.sub_sat_s(x, y), i16x8.splat(0)))));
  }
}

export function pcm8MixNegative(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const x = v128.load(a + 16 * i);
    const y = v128.load(b + 16 * i);
    store<u16>(dst + 2 * i, u16(i8x16.bitmask(i8x16.lt_s(i8x16.add_sat_s(x, y), i8x16.splat(0)))));
  }
}
