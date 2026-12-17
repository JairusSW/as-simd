export { prefixLumaChain } from "./prefix-chain-hand";

@inline function mixPcm(src: usize, mix: usize): v128 {
  return i16x8.add_sat_s(v128.load(src), v128.load(mix));
}

@inline function floorPcm(value: v128): v128 {
  return i16x8.max_s(value, i16x8.splat(-12000));
}

export function prefixPcmChain(dst: usize, src: usize, mix: usize, blocks: u32, active: u32): u32 {
  const limited = (active >>> 1) + (blocks >>> 2);
  const common = min(blocks, min(active, limited));
  const suffix = min(blocks, max(active, limited));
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
  for (let j = common; j < suffix; ++j) {
    const offset = j << 4;
    v128.store(dst + offset, i16x8.shr_s(v128.load(dst + offset), 1));
  }
  for (let j = common; j < limited; ++j) {
    const offset = j << 4;
    v128.store(dst + offset, i16x8.min_s(v128.load(dst + offset), v128.load(mix + offset)));
  }
  for (let j = common; j < suffix; ++j) {
    const offset = j << 4;
    v128.store(dst + offset, floorPcm(v128.load(dst + offset)));
  }
  for (let j = suffix; j < blocks; ++j) {
    const offset = j << 4;
    v128.store(dst + offset, floorPcm(i16x8.shr_s(v128.load(dst + offset), 1)));
  }
  const last = blocks ? blocks : limited ? limited : active;
  return blocks ^ (last ? (last - 1) << 4 : 0);
}
