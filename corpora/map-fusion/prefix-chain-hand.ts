@inline function brighten(src: usize): v128 {
  return i8x16.add_sat_u(v128.load(src), i8x16.splat(24));
}

@inline function clipLuma(value: v128): v128 {
  return i8x16.min_u(value, i8x16.splat(<i8>224));
}

export function prefixLumaChain(dst: usize, src: usize, overlay: usize, blocks: u32, interior: u32): u32 {
  const blend = (blocks >>> 1) + (interior >>> 1);
  const common = min(blocks, min(interior, blend));
  let i: u32 = 0;
  for (; i < common; ++i) {
    const offset = i << 4;
    v128.store(dst + offset, i8x16.avgr_u(clipLuma(brighten(src + offset)), v128.load(overlay + offset)));
  }
  for (; i < blocks; ++i) {
    const offset = i << 4;
    v128.store(dst + offset, brighten(src + offset));
  }
  for (let j = common; j < interior; ++j) {
    const offset = j << 4;
    v128.store(dst + offset, clipLuma(v128.load(dst + offset)));
  }
  for (let k = common; k < blend; ++k) {
    const offset = k << 4;
    v128.store(dst + offset, i8x16.avgr_u(v128.load(dst + offset), v128.load(overlay + offset)));
  }
  return blocks ^ (interior << 1) ^ (blend << 2);
}

@inline function mixPcm(src: usize, mix: usize): v128 {
  return i16x8.add_sat_s(v128.load(src), v128.load(mix));
}

@inline function floorPcm(value: v128): v128 {
  return i16x8.max_s(value, i16x8.splat(-12000));
}

export function prefixPcmChain(dst: usize, src: usize, mix: usize, blocks: u32, active: u32): u32 {
  const limited = (active >>> 1) + (blocks >>> 2);
  const common = min(blocks, min(active, limited));
  let i: u32 = 0;
  for (; i < common; ++i) {
    const offset = i << 4;
    const sample = i16x8.shr_s(mixPcm(src + offset, mix + offset), 1);
    v128.store(dst + offset, floorPcm(i16x8.min_s(sample, v128.load(mix + offset))));
  }
  for (; i < active; ++i) {
    const offset = i << 4;
    v128.store(dst + offset, mixPcm(src + offset, mix + offset));
  }
  for (let j = common; j < blocks; ++j) {
    const offset = j << 4;
    v128.store(dst + offset, i16x8.shr_s(v128.load(dst + offset), 1));
  }
  for (let j = common; j < limited; ++j) {
    const offset = j << 4;
    v128.store(dst + offset, i16x8.min_s(v128.load(dst + offset), v128.load(mix + offset)));
  }
  for (let j = common; j < blocks; ++j) {
    const offset = j << 4;
    v128.store(dst + offset, floorPcm(v128.load(dst + offset)));
  }
  const last = blocks ? blocks : limited ? limited : active;
  return blocks ^ (last ? (last - 1) << 4 : 0);
}
