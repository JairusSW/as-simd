@inline
export function rangePcmMagnitude(dst: usize, src: usize, _: usize, first: u32, end: u32): void {
  for (let i: u32 = first; i < end; ++i) {
    const input: v128 = v128.load(src + (usize(i) << 4));
    const result = i16x8.abs(input);
    v128.store(dst + (usize(i) << 4), result);
  }
}

@inline
export function rangeLumaBrightness(dst: usize, src: usize, _: usize, first: u32, end: u32): void {
  for (let i: u32 = first; i < end; ++i) {
    const offset = usize(i) * 16;
    const input = v128.load(src + offset);
    const bias = i8x16.splat(24);
    const result = i8x16.add_sat_u(input, bias);
    v128.store(dst + offset, result);
  }
}

@inline
export function rangeThresholdImage(dst: usize, src: usize, _: usize, first: i32, end: i32): void {
  for (let i: i32 = first; i < end; ++i) {
    const offset = usize(i) * 16;
    const input = v128.load(src + offset);
    const threshold = i8x16.splat(95);
    v128.store(offset + dst, i8x16.gt_u(input, threshold));
  }
}

@inline
export function rangeVectorGain(dst: usize, src: usize, _: usize, first: u32, end: u32): void {
  for (let i: u32 = first; i < end; i++) {
    const offset = usize(i) << 4;
    const input: v128 = v128.load(src + offset);
    const factor: v128 = f32x4.splat(0.75);
    const output: v128 = f32x4.mul(input, factor);
    v128.store(dst + offset, output);
  }
}

@inline
export function rangeVectorBias(dst: usize, src: usize, _: usize, first: i32, end: i32): void {
  for (let i: i32 = first; i < end; ++i) {
    const offset = usize(i) << 4;
    const input = v128.load(offset + src);
    const bias = f32x4.splat(1.25);
    v128.store(dst + offset, f32x4.add(input, bias));
  }
}

@inline
export function rangePcmMix(dst: usize, a: usize, b: usize, first: i32, end: i32): void {
  for (let i: i32 = first; i < end; ++i) {
    const offset = usize(i) << 4;
    const left = v128.load(a + offset);
    const right = v128.load(b + offset);
    const mixed = i16x8.add_sat_s(left, right);
    v128.store(dst + offset, mixed);
  }
}

@inline
export function rangeBitmapDifference(dst: usize, a: usize, b: usize, first: u32, end: u32): void {
  for (let i: u32 = first; i < end; ++i) {
    const offset = usize(i) * 16;
    const included = v128.load(a + offset);
    const excluded = v128.load(b + offset);
    const mask = v128.andnot(included, excluded);
    v128.store(dst + offset, mask);
  }
}

export function rangeGuardedDifference(dst: usize, a: usize, b: usize, first: u32, end: u32): void {
  if (first < end) {
    for (let i: u32 = first; i < end; ++i) {
      const offset = usize(i) << 4;
      const included = v128.load(a + offset);
      const excluded = v128.load(b + offset);
      v128.store(dst + offset, v128.andnot(included, excluded));
    }
  }
}

export function rangeShadowedMagnitude(dst: usize, src: usize, _: usize, first: u32, end: u32): void {
  const shifted = src + 1;
  if (first < end) {
    const src = shifted;
    for (let i: u32 = first; i < end; ++i) {
      const offset = usize(i) << 4;
      v128.store(dst + offset, i16x8.abs(v128.load(src + offset)));
    }
  }
}

@inline
export function rangeRaidParity(dst: usize, a: usize, b: usize, first: i32, end: i32): void {
  for (let i: i32 = first; i < end; ++i) {
    const offset = usize(i) << 4;
    const left = v128.load(a + offset);
    const right = v128.load(b + offset);
    const delta = v128.xor(left, right);
    const oldParity = v128.load(dst + offset);
    const newParity = v128.xor(delta, oldParity);
    v128.store(dst + offset, newParity);
  }
}

export function rangeByteResidual(dst: usize, a: usize, b: usize, first: i32, end: i32): void {
  for (let i: i32 = first; i < end; ++i) {
    const offset = usize(i) << 4;
    const left = v128.load(a + offset);
    const right = v128.load(b + offset);
    v128.store(dst + offset, i8x16.sub(left, right));
  }
}

export function rangeDepthBlend(dst: usize, a: usize, b: usize, first: i32, end: i32): void {
  for (let i: i32 = first; i < end; ++i) {
    const offset = usize(i) << 4;
    const left = v128.load(a + offset);
    const right = v128.load(b + offset);
    v128.store(dst + offset, v128.xor(i16x8.avgr_u(left, right), v128.load(a + offset)));
  }
}

export function rangePixelBlend(dst: usize, a: usize, b: usize, first: i32, end: i32): void {
  for (let i: i32 = first; i < end; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i8x16.avgr_u(v128.load(a + offset), v128.load(b + offset)));
  }
}

export function rangeCounterAdd(dst: usize, a: usize, b: usize, first: i32, end: i32): void {
  for (let i: i32 = first; i < end; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i32x4.add(v128.load(a + offset), v128.load(b + offset)));
  }
}

export function rangeTimestampDelta(dst: usize, a: usize, b: usize, first: i32, end: i32): void {
  for (let i: i32 = first; i < end; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i64x2.sub(v128.load(a + offset), v128.load(b + offset)));
  }
}
