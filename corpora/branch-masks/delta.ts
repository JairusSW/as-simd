export function brightening(dst: usize, image: usize, reference: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(image);
    const b = v128.load(reference);
    v128.store(dst, v128.and(i8x16.sub(a, b), i8x16.gt_u(a, b)));
    dst += 16;
    image += 16;
    reference += 16;
  }
}

export function positivePcm(dst: usize, signal: usize, noise: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(signal);
    const b = v128.load(noise);
    v128.store(dst, v128.and(i16x8.le_s(b, a), i16x8.sub(a, b)));
    dst += 16;
    signal += 16;
    noise += 16;
  }
}

export { changedCounters as signedDelta } from "./stream";

export function increasedCounters(dst: usize, current: usize, previous: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const a = v128.load(current + offset);
    const b = v128.load(previous + offset);
    v128.store(dst + offset, v128.and(i32x4.sub(a, b), i32x4.ge_u(a, b)));
  }
}
