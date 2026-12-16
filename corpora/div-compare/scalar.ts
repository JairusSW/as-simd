export function scalarAudioGate(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    store<u32>(dst, load<f32>(src) / 3 > 0.5 ? u32.MAX_VALUE : 0);
    dst += 4;
    src += 4;
  }
}

export function scalarSensorGate64(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    store<u64>(dst, load<f64>(src) / -1000 <= 0.5 ? u64.MAX_VALUE : 0);
    dst += 8;
    src += 8;
  }
}
