export function brightening(dst: usize, image: usize, reference: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i8x16.sub_sat_u(v128.load(image), v128.load(reference)));
    dst += 16;
    image += 16;
    reference += 16;
  }
}

export function positivePcm(dst: usize, signal: usize, noise: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(signal);
    const b = v128.load(noise);
    v128.store(dst, i16x8.sub(i16x8.max_s(a, b), b));
    dst += 16;
    signal += 16;
    noise += 16;
  }
}

export function signedDelta(dst: usize, current: usize, previous: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const a = v128.load(current + offset);
    const b = v128.load(previous + offset);
    v128.store(dst + offset, i32x4.sub(i32x4.max_s(a, b), b));
  }
}

export function increasedCounters(dst: usize, current: usize, previous: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const a = v128.load(current + offset);
    const b = v128.load(previous + offset);
    v128.store(dst + offset, i32x4.sub(i32x4.max_u(a, b), b));
  }
}
