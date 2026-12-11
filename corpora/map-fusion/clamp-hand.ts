import { floatBlendChain as separatePasses } from "./chains";
export { lumaMaskChain, pcmMixChain } from "./chains";

@inline function blend(a: v128, b: v128): v128 {
  const mixed = f32x4.add(f32x4.mul(a, f32x4.splat(0.75)), f32x4.mul(b, f32x4.splat(0.25)));
  const biased = f32x4.add(mixed, f32x4.splat(0.125));
  return f32x4.pmin(f32x4.pmax(biased, f32x4.splat(0)), f32x4.splat(1));
}

export function floatBlendChain(dst: usize, a: usize, b: usize, blocks: u32): void {
  const span = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  if (ASC_FEATURE_THREADS || u64(dst) + span > limit || u64(a) + span > limit ||
      u64(b) + span > limit || (dst > a && u64(a) + span > dst) ||
      (dst > b && u64(b) + span > dst)) {
    separatePasses(dst, a, b, blocks);
    return;
  }
  while (blocks >= 4) {
    v128.store(dst, blend(v128.load(a), v128.load(b)));
    v128.store(dst, blend(v128.load(a, 16), v128.load(b, 16)), 16);
    v128.store(dst, blend(v128.load(a, 32), v128.load(b, 32)), 32);
    v128.store(dst, blend(v128.load(a, 48), v128.load(b, 48)), 48);
    dst += 64;
    a += 64;
    b += 64;
    blocks -= 4;
  }
  while (blocks--) {
    v128.store(dst, blend(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}
