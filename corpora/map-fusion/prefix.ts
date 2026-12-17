// The blend clips only the interior. The first pass still writes the edge.
export function prefixLuma(dst: usize, src: usize, overlay: usize, blocks: u32, interior: u32): u32 {
  let i: u32 = 0;
  for (; i < blocks; ++i) {
    const offset = i << 4;
    v128.store(dst + offset, i8x16.add_sat_u(v128.load(src + offset), i8x16.splat(24)));
  }
  let j: u32 = 0;
  for (; j < interior; ++j) {
    const offset = j << 4;
    v128.store(dst + offset, i8x16.avgr_u(v128.load(dst + offset), v128.load(overlay + offset)));
  }
  return i ^ (j << 1);
}

// Mix the active source prefix, then apply the sidechain ceiling to the entire track.
export function prefixPcm(dst: usize, src: usize, mix: usize, blocks: u32, active: u32): u32 {
  let i: u32 = 0, offset: u32 = 0;
  for (; i < active; ++i) {
    offset = i << 4;
    v128.store(dst + offset, i16x8.add_sat_s(v128.load(src + offset), v128.load(mix + offset)));
  }
  // The same loop index and byte offset remain live in both passes.
  for (i = 0; i < blocks; ++i) {
    offset = i << 4;
    v128.store(dst + offset, i16x8.min_s(v128.load(dst + offset), v128.load(mix + offset)));
  }
  return i ^ offset;
}

export function prefixGainBias(dst: usize, src: usize, bias: usize, blocks: u32, active: u32): u32 {
  let i: u32 = 0;
  for (; i < blocks; ++i) {
    const offset = i << 4;
    v128.store(dst + offset, f32x4.mul(v128.load(src + offset), f32x4.splat(0.75)));
  }
  let j: u32 = 0;
  for (; j < active; ++j) {
    const offset = j << 4;
    v128.store(dst + offset, f32x4.add(v128.load(dst + offset), v128.load(bias + offset)));
  }
  return i ^ (j << 1);
}
