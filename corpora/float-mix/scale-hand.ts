@inline function scaleWord(word: u64, gain: bool): u64 {
  if (((word ^ (word << 1)) & 0x4000000040000000) == 0x4000000040000000)
    return gain ? word + 0x0080000000800000 : word - 0x0100000001000000;
  const factor: f32 = gain ? 2.0 : 0.25;
  const lo = reinterpret<u32>(reinterpret<f32>(u32(word)) * factor);
  const hi = reinterpret<u32>(reinterpret<f32>(u32(word >> 32)) * factor);
  return u64(lo) | (u64(hi) << 32);
}

@inline function scale(dst: usize, src: usize, blocks: u32, gain: bool): void {
  while (blocks--) {
    const lo = scaleWord(load<u64>(src), gain);
    const hi = scaleWord(load<u64>(src, 8), gain);
    store<u64>(dst, hi, 8);
    store<u64>(dst, lo);
    dst += 16;
    src += 16;
  }
}

export function audioGain(dst: usize, src: usize, unused: usize, blocks: u32): void {
  scale(dst, src, blocks, true);
}

export function hdrAttenuation(dst: usize, src: usize, unused: usize, blocks: u32): void {
  scale(dst, src, blocks, false);
}

export function normalizePower(dst: usize, src: usize, unused: usize, blocks: u32): void {
  scale(dst, src, blocks, false);
}
