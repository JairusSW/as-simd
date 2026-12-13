@inline
function double<Pcm>(x: u64): u64 {
  if (isBoolean<Pcm>()) {
    const sign: u64 = 0x8000800080008000;
    const flip = ((x ^ (x << 1)) & sign) >> 15;
    const move = ((x & sign) >> 15) * 65535;
    const limit = 0x7fff7fff7fff7fff ^ move;
    const mask = flip * 65535;
    return (((x & ~sign) << 1) & ~mask) | (limit & mask);
  }
  const sign: u64 = 0x8080808080808080;
  return ((x & ~sign) << 1) | (((x & sign) >> 7) * 255);
}

@inline
function gain<Pcm, Quad>(x: u64): u64 {
  const y = double<Pcm>(x);
  return isBoolean<Quad>() ? double<Pcm>(y) : y;
}

@inline
function apply<Pcm, Quad>(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const lo = load<u64>(src), hi = load<u64>(src, 8);
    store<u64>(dst, gain<Pcm, Quad>(hi), 8);
    store<u64>(dst, gain<Pcm, Quad>(lo));
    src += 16; dst += 16;
  }
}

export function pcmGain2(dst: usize, a: usize, unused: usize, blocks: u32): void { apply<bool, i32>(dst, a, blocks); }
export function pcmGain4(dst: usize, a: usize, unused: usize, blocks: u32): void { apply<bool, bool>(dst, a, blocks); }
export function lumaGain2(dst: usize, a: usize, unused: usize, blocks: u32): void { apply<i32, i32>(dst, a, blocks); }
export function lumaGain4(dst: usize, a: usize, unused: usize, blocks: u32): void { apply<i32, bool>(dst, a, blocks); }
