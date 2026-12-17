export function shadowBlend(dst: usize, image: usize, overlay: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(image);
    const b = v128.load(overlay);
    // Soften dark pixels while leaving the rest of the image unchanged.
    v128.store(dst, v128.bitselect(i8x16.avgr_u(a, b), a, i8x16.lt_u(a, b)));
    dst += 16;
    image += 16;
    overlay += 16;
  }
}

export function lowerEnvelope(dst: usize, dry: usize, wet: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const a = v128.load(dry + offset);
    const b = v128.load(wet + offset);
    v128.store(dst + offset, v128.bitselect(b, a, i16x8.ge_s(a, b)));
  }
}

export function floorDepth(dst: usize, depth: usize, floor: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(depth);
    const b = v128.load(floor);
    v128.store(dst, v128.bitselect(a, b, i16x8.gt_u(a, b)));
    dst += 16;
    depth += 16;
    floor += 16;
  }
}

export function changedCounters(dst: usize, current: usize, previous: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const a = v128.load(current + offset);
    const b = v128.load(previous + offset);
    v128.store(dst + offset, v128.and(i32x4.gt_s(a, b), i32x4.sub(a, b)));
  }
}
