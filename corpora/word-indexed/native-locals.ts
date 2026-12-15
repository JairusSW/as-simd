// The same eight indexed workloads, with explicitly named SIMD values.

export function pcmMagnitude(dst: usize, src: usize, _: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const input: v128 = v128.load(src + (usize(i) << 4));
    const result = i16x8.abs(input);
    v128.store(dst + (usize(i) << 4), result);
  }
}

export function lumaBrightness(dst: usize, src: usize, _: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) * 16;
    const input = v128.load(src + offset);
    const bias = i8x16.splat(24);
    const result = i8x16.add_sat_u(input, bias);
    v128.store(dst + offset, result);
  }
}

export function thresholdImage(dst: usize, src: usize, _: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) * 16;
    const input = v128.load(src + offset);
    const threshold = i8x16.splat(95);
    v128.store(offset + dst, i8x16.gt_u(input, threshold));
  }
}

export function vectorGain(dst: usize, src: usize, _: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    const input: v128 = v128.load(src + offset);
    const factor: v128 = f32x4.splat(0.75);
    const output: v128 = f32x4.mul(input, factor);
    v128.store(dst + offset, output);
  }
}

export function vectorBias(dst: usize, src: usize, _: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const input = v128.load(offset + src);
    const bias = f32x4.splat(1.25);
    v128.store(dst + offset, f32x4.add(input, bias));
  }
}

export function pcmMix(dst: usize, a: usize, b: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const left = v128.load(a + offset);
    const right = v128.load(b + offset);
    const mixed = i16x8.add_sat_s(left, right);
    v128.store(dst + offset, mixed);
  }
}

export function bitmapDifference(dst: usize, a: usize, b: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) * 16;
    const included = v128.load(a + offset);
    const excluded = v128.load(b + offset);
    const mask = v128.andnot(included, excluded);
    v128.store(dst + offset, mask);
  }
}

export function raidParity(dst: usize, a: usize, b: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const left = v128.load(a + offset);
    const right = v128.load(b + offset);
    const delta = v128.xor(left, right);
    const oldParity = v128.load(dst + offset);
    const newParity = v128.xor(delta, oldParity);
    v128.store(dst + offset, newParity);
  }
}
