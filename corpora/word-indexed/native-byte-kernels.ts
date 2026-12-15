@inline
export function bytesPcmMagnitude(dst: usize, src: usize, _: usize, first: u32, end: u32): void {
  for (let i: u32 = first; i < end; i += 16) {
    const input: v128 = v128.load(src + usize(i));
    const result = i16x8.abs(input);
    v128.store(dst + usize(i), result);
  }
}

@inline
export function bytesLumaBrightness(dst: usize, src: usize, _: usize, first: u32, end: u32): void {
  for (let i: u32 = first; i < end; i += 16) {
    const offset = usize(i);
    const input = v128.load(src + offset);
    const bias = i8x16.splat(24);
    const result = i8x16.add_sat_u(input, bias);
    v128.store(dst + offset, result);
  }
}

@inline
export function bytesThresholdImage(dst: usize, src: usize, _: usize, first: usize, end: usize): void {
  for (let i: usize = first; i < end; i += 16) {
    const offset = usize(i);
    const input = v128.load(src + offset);
    const threshold = i8x16.splat(95);
    v128.store(offset + dst, i8x16.gt_u(input, threshold));
  }
}

@inline
export function bytesVectorGain(dst: usize, src: usize, _: usize, first: u32, end: u32): void {
  for (let i: u32 = first; i < end; i += 16) {
    const offset = usize(i);
    const input: v128 = v128.load(src + offset);
    const factor: v128 = f32x4.splat(0.75);
    const output: v128 = f32x4.mul(input, factor);
    v128.store(dst + offset, output);
  }
}

@inline
export function bytesVectorBias(dst: usize, src: usize, _: usize, first: usize, end: usize): void {
  for (let i: usize = first; i < end; i += 16) {
    const offset = usize(i);
    const input = v128.load(offset + src);
    const bias = f32x4.splat(1.25);
    v128.store(dst + offset, f32x4.add(input, bias));
  }
}

@inline
export function bytesPcmMix(dst: usize, a: usize, b: usize, first: usize, end: usize): void {
  for (let i: usize = first; i < end; i += 16) {
    const offset = usize(i);
    const left = v128.load(a + offset);
    const right = v128.load(b + offset);
    const mixed = i16x8.add_sat_s(left, right);
    v128.store(dst + offset, mixed);
  }
}

@inline
export function bytesBitmapDifference(dst: usize, a: usize, b: usize, first: u32, end: u32): void {
  for (let i: u32 = first; i < end; i += 16) {
    const offset = usize(i);
    const included = v128.load(a + offset);
    const excluded = v128.load(b + offset);
    const mask = v128.andnot(included, excluded);
    v128.store(dst + offset, mask);
  }
}

@inline
export function bytesRaidParity(dst: usize, a: usize, b: usize, first: usize, end: usize): void {
  for (let i: usize = first; i < end; i += 16) {
    const offset = usize(i);
    const left = v128.load(a + offset);
    const right = v128.load(b + offset);
    const delta = v128.xor(left, right);
    const oldParity = v128.load(dst + offset);
    const newParity = v128.xor(delta, oldParity);
    v128.store(dst + offset, newParity);
  }
}

export function bytesSignedMagnitude(dst: usize, src: usize, _: usize, first: i32, end: i32): void {
  for (let i: i32 = first; i < end; i += 16) {
    const input = v128.load(src + <usize>i);
    v128.store(dst + (i as usize), i16x8.abs(input));
  }
}

export function bytesSignedZero(dst: usize, src: usize, _: usize, end: i32): void {
  for (let i: i32 = 0; i < end; i += 16) {
    const input = v128.load(src + <usize>i);
    v128.store(dst + (i as usize), i16x8.abs(input));
  }
}
