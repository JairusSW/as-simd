@inline function dotWord(word: u64, left: i32, right: i32, offset: i32): u64 {
  const mask: u64 = 0x0000ffff0000ffff;
  const top: u64 = 0x8000000080000000;
  const a = left < 0 ? -left : left;
  const b = right < 0 ? -right : right;
  const leftBias = left < 0 ? 32767 : 32768;
  const rightBias = right < 0 ? 32767 : 32768;
  const bits = u64(u32(leftBias | (rightBias << 16)));
  const biased = word ^ (bits | (bits << 32));
  const lower = biased & mask;
  const upper = (biased >> 16) & mask;
  const product = a == b ? (lower + upper) * u64(a) : lower * u64(a) + upper * u64(b);
  const biasLane = u64(u32(a * leftBias + b * rightBias - offset));
  const bias = biasLane | (biasLane << 32);
  return ((product | top) - (bias & ~top)) ^ (~(product ^ bias) & top);
}

@inline function dotBuffer(dst: usize, src: usize, blocks: u32, left: i32, right: i32, offset: i32): void {
  const limit = u64(memory.size()) << 16;
  const fits = u64(dst) + (u64(blocks) << 4) <= limit;
  while (blocks--) {
    const lo = load<u64>(src);
    const hi = load<u64>(src, 8);
    if (!fits && u64(dst) + 16 > limit) unreachable();
    store<u64>(dst, dotWord(lo, left, right, offset));
    store<u64>(dst, dotWord(hi, left, right, offset), 8);
    dst += 16;
    src += 16;
  }
}

export function stereoMid(dst: usize, src: usize, unused: usize, blocks: u32): void {
  dotBuffer(dst, src, blocks, 16384, 16384, isDefined(HALFWORD_BIAS) && HALFWORD_BIAS ? 16384 : 0);
}

export function stereoSide(dst: usize, src: usize, unused: usize, blocks: u32): void {
  dotBuffer(dst, src, blocks, 8192, -8192, isDefined(HALFWORD_BIAS) && HALFWORD_BIAS ? 1073741824 : 0);
}

export function colorMix(dst: usize, src: usize, unused: usize, blocks: u32): void {
  dotBuffer(dst, src, blocks, 4899, 9617, isDefined(HALFWORD_BIAS) && HALFWORD_BIAS ? -1073741824 : 0);
}

export function fullNegative(dst: usize, src: usize, unused: usize, blocks: u32): void {
  dotBuffer(dst, src, blocks, -32768, -32768, isDefined(HALFWORD_BIAS) && HALFWORD_BIAS ? 2147483647 : 0);
}
