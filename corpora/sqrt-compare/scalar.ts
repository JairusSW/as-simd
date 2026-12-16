export function scalarLimit(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    store<u32>(dst, sqrt<f32>(load<f32>(src)) <= 2.0 ? u32.MAX_VALUE : 0);
    dst += 4;
    src += 4;
  }
}

export function scalarGate64(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    store<u64>(dst, sqrt<f64>(load<f64>(src)) > 0.5 ? u64.MAX_VALUE : 0);
    dst += 8;
    src += 8;
  }
}
