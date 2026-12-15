export function scaleRamp(dst: usize, src: usize, settings: usize, blocks: u32): void {
  let divisor = load<f32>(settings);
  while (blocks--) {
    v128.store(dst, f32x4.div(v128.load(src), f32x4.splat(divisor)));
    divisor += 1.0;
    dst += 16;
    src += 16;
  }
}
