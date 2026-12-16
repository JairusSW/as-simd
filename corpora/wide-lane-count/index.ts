export function audioClipCount(dst: usize, src: usize, unused: usize, blocks: u32): void {
  let count: u32 = 0;
  while (blocks--) {
    const x = v128.load(src);
    const clipped = v128.or(f32x4.lt(x, f32x4.splat(-1)), f32x4.gt(x, f32x4.splat(1)));
    count += popcnt(i32x4.bitmask(clipped));
    src += 16;
  }
  store<u32>(dst, count);
}

export function floatSampleSummary(dst: usize, src: usize, unused: usize, blocks: u32): void {
  let missing: u32 = 0, loud: u32 = 0;
  while (blocks--) {
    const x = v128.load(src);
    missing += popcnt(i32x4.bitmask(f32x4.ne(x, x)));
    loud += popcnt(i32x4.bitmask(f32x4.gt(f32x4.abs(x), f32x4.splat(1.5))));
    src += 16;
  }
  store<u32>(dst, missing);
  store<u32>(dst, loud, 4);
}

export function telemetryCount(dst: usize, src: usize, unused: usize, blocks: u32): void {
  let count: u32 = 0;
  while (blocks--) {
    const x = v128.load(src);
    const valid = v128.and(f64x2.ge(x, f64x2.splat(0)), f64x2.lt(x, f64x2.splat(0.001)));
    count += popcnt(i64x2.bitmask(valid));
    src += 16;
  }
  store<u32>(dst, count);
}

export function integerWatermark(dst: usize, src: usize, unused: usize, blocks: u32): void {
  let count: u32 = 0;
  while (blocks--) {
    count += popcnt(i32x4.bitmask(i32x4.gt_u(v128.load(src), i32x4.splat(0x71000000))));
    src += 16;
  }
  store<u32>(dst, count);
}
