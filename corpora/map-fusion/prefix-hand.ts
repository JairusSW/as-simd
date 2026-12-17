@inline function brighten(src: usize): v128 {
  return i8x16.add_sat_u(v128.load(src), i8x16.splat(24));
}

export function prefixLuma(dst: usize, src: usize, overlay: usize, blocks: u32, interior: u32): u32 {
  const common = min(blocks, interior);
  let i: u32 = 0;
  for (; i < common; ++i) {
    const offset = i << 4;
    v128.store(dst + offset, i8x16.avgr_u(brighten(src + offset), v128.load(overlay + offset)));
  }
  for (; i < blocks; ++i) v128.store(dst + (i << 4), brighten(src + (i << 4)));
  for (let j = common; j < interior; ++j) {
    const offset = j << 4;
    v128.store(dst + offset, i8x16.avgr_u(v128.load(dst + offset), v128.load(overlay + offset)));
  }
  return blocks ^ (interior << 1);
}

@inline function mixPcm(src: usize, mix: usize): v128 {
  return i16x8.add_sat_s(v128.load(src), v128.load(mix));
}

export function prefixPcm(dst: usize, src: usize, mix: usize, blocks: u32, active: u32): u32 {
  const common = min(blocks, active);
  let i: u32 = 0;
  for (; i < common; ++i) {
    const offset = i << 4;
    v128.store(dst + offset, i16x8.min_s(mixPcm(src + offset, mix + offset), v128.load(mix + offset)));
  }
  for (; i < active; ++i) {
    const offset = i << 4;
    v128.store(dst + offset, mixPcm(src + offset, mix + offset));
  }
  for (let j = common; j < blocks; ++j) {
    const offset = j << 4;
    v128.store(dst + offset, i16x8.min_s(v128.load(dst + offset), v128.load(mix + offset)));
  }
  const mixed = active ? (active - 1) << 4 : 0;
  const last = blocks ? (blocks - 1) << 4 : mixed;
  return blocks ^ last;
}

@inline function gain(src: usize): v128 {
  return f32x4.mul(v128.load(src), f32x4.splat(0.75));
}

export function prefixGainBias(dst: usize, src: usize, bias: usize, blocks: u32, active: u32): u32 {
  const common = min(blocks, active);
  let i: u32 = 0;
  for (; i < common; ++i) {
    const offset = i << 4;
    v128.store(dst + offset, f32x4.add(gain(src + offset), v128.load(bias + offset)));
  }
  for (; i < blocks; ++i) v128.store(dst + (i << 4), gain(src + (i << 4)));
  for (let j = common; j < active; ++j) {
    const offset = j << 4;
    v128.store(dst + offset, f32x4.add(v128.load(dst + offset), v128.load(bias + offset)));
  }
  return blocks ^ (active << 1);
}
