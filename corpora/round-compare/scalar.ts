export function scalarNearestGate(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    store<u32>(dst, nearest<f32>(load<f32>(src)) >= 3 ? u32.MAX_VALUE : 0);
    dst += 4;
    src += 4;
  }
}

export function scalarDeadline64(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    store<u64>(dst, ceil<f64>(load<f64>(src)) <= 4 ? u64.MAX_VALUE : 0);
    dst += 8;
    src += 8;
  }
}
