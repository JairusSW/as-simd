import * as original from "./index";

@inline function pixel(value: v128, operation: i32): v128 {
  if (operation == 0) {
    const adjusted = i16x8.add_sat_s(value, i16x8.splat(4096));
    return i16x8.min_s(adjusted, i16x8.splat(24000));
  }
  if (operation == 1) {
    const adjusted = i8x16.add_sat_u(value, i8x16.splat(32));
    return i8x16.gt_u(adjusted, i8x16.splat(120));
  }
  return f32x4.add(f32x4.mul(value, f32x4.splat(0.75)), f32x4.splat(0.25));
}

@inline function process(dst: usize, src: usize, blocks: u32, operation: i32): void {
  const bytes = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  if (ASC_FEATURE_THREADS || u64(dst) + bytes > limit || u64(src) + bytes > limit ||
      (dst > src && u64(src) + bytes > u64(dst))) {
    if (operation == 0) original.pcmLimit(dst, src, blocks);
    else if (operation == 1) original.lumaThreshold(dst, src, blocks);
    else original.floatGainBias(dst, src, blocks);
    return;
  }
  while (blocks >= 4) {
    v128.store(dst, pixel(v128.load(src), operation));
    v128.store(dst, pixel(v128.load(src, 16), operation), 16);
    v128.store(dst, pixel(v128.load(src, 32), operation), 32);
    v128.store(dst, pixel(v128.load(src, 48), operation), 48);
    src += 64;
    dst += 64;
    blocks -= 4;
  }
  while (blocks--) {
    v128.store(dst, pixel(v128.load(src), operation));
    src += 16;
    dst += 16;
  }
}

export function pcmLimit(dst: usize, src: usize, blocks: u32): void { process(dst, src, blocks, 0); }
export function lumaThreshold(dst: usize, src: usize, blocks: u32): void { process(dst, src, blocks, 1); }
export function floatGainBias(dst: usize, src: usize, blocks: u32): void { process(dst, src, blocks, 2); }
