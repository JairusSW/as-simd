// Fixed-point gain with the wrapping arithmetic used by integer PCM effects.
export function pcmGain(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, i16x8.mul(v128.load(src), i16x8.splat(3)));
    dst += 16;
    src += 16;
  }
}

// One step of a reversible integer color transform, modulo the channel width.
export function colorResidual(dst: usize, src: usize, reference: usize, blocks: u32): void {
  const gain: i16 = -17;
  while (blocks--) {
    v128.store(dst, i16x8.sub(v128.load(src), i16x8.mul(i16x8.splat(gain), v128.load(reference))));
    dst += 16;
    src += 16;
    reference += 16;
  }
}

// A dynamic gain with a bias. The coefficient is uniform across all lanes.
export function pcmBias(dst: usize, src: usize, coefficient: i32, blocks: u32): void {
  const gain: i16 = i16(coefficient);
  while (blocks--) {
    v128.store(dst, i16x8.add(i16x8.mul(v128.load(src), i16x8.splat(gain)), i16x8.splat(31)));
    dst += 16;
    src += 16;
  }
}

