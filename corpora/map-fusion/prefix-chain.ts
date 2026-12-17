// Convert the full image, limit brightness in the interior, then blend a wider ROI.
export function prefixLumaChain(dst: usize, src: usize, overlay: usize, blocks: u32, interior: u32): u32 {
  const blend = (blocks >>> 1) + (interior >>> 1);
  let i: u32 = 0;
  for (; i < blocks; ++i) {
    const offset = i << 4;
    v128.store(dst + offset, i8x16.add_sat_u(v128.load(src + offset), i8x16.splat(24)));
  }
  let j: u32 = 0;
  for (; j < interior; ++j) {
    const offset = j << 4;
    v128.store(dst + offset, i8x16.min_u(v128.load(dst + offset), i8x16.splat(<i8>224)));
  }
  let k: u32 = 0;
  for (; k < blend; ++k) {
    const offset = k << 4;
    v128.store(dst + offset, i8x16.avgr_u(v128.load(dst + offset), v128.load(overlay + offset)));
  }
  return i ^ (j << 1) ^ (k << 2);
}

// Mix an active segment, apply track gain, limit a subregion and clamp the track.
export function prefixPcmChain(dst: usize, src: usize, mix: usize, blocks: u32, active: u32): u32 {
  const limited = (active >>> 1) + (blocks >>> 2);
  let i: u32 = 0, offset: u32 = 0;
  for (; i < active; ++i) {
    offset = i << 4;
    v128.store(dst + offset, i16x8.add_sat_s(v128.load(src + offset), v128.load(mix + offset)));
  }
  for (i = 0; i < blocks; ++i) {
    offset = i << 4;
    v128.store(dst + offset, i16x8.shr_s(v128.load(dst + offset), 1));
  }
  for (i = 0; i < limited; ++i) {
    offset = i << 4;
    v128.store(dst + offset, i16x8.min_s(v128.load(dst + offset), v128.load(mix + offset)));
  }
  for (i = 0; i < blocks; ++i) {
    offset = i << 4;
    v128.store(dst + offset, i16x8.max_s(v128.load(dst + offset), i16x8.splat(-12000)));
  }
  return i ^ offset;
}
