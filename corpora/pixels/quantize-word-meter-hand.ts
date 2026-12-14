@inline function sample<PCM>(value: f32): u64 {
  if (isBoolean<PCM>())
    return u64(u16(min<i32>(32767, max<i32>(-32768, i32(nearest<f32>(value * 32768))))));
  return u64(min<i32>(255, max<i32>(0, i32(nearest<f32>(value * 255)))));
}

@inline function pack<PCM, High>(src: usize): u64 {
  const offset: usize = isBoolean<High>() ? (isBoolean<PCM>() ? 16 : 32) : 0;
  if (isBoolean<PCM>())
    return sample<PCM>(load<f32>(src, offset)) | (sample<PCM>(load<f32>(src, offset + 4)) << 16) |
      (sample<PCM>(load<f32>(src, offset + 8)) << 32) | (sample<PCM>(load<f32>(src, offset + 12)) << 48);
  return sample<PCM>(load<f32>(src, offset)) | (sample<PCM>(load<f32>(src, offset + 4)) << 8) |
    (sample<PCM>(load<f32>(src, offset + 8)) << 16) | (sample<PCM>(load<f32>(src, offset + 12)) << 24) |
    (sample<PCM>(load<f32>(src, offset + 16)) << 32) | (sample<PCM>(load<f32>(src, offset + 20)) << 40) |
    (sample<PCM>(load<f32>(src, offset + 24)) << 48) | (sample<PCM>(load<f32>(src, offset + 28)) << 56);
}

@inline function railFlags(word: u64): u64 {
  const top: u64 = 0x8000800080008000;
  const below = ~((word & 0x7ffe7ffe7ffe7ffe) + ~top);
  const above = ~((~word & ~top) + ~top);
  return ((below & word) | (above & ~word)) & top;
}

@inline function whiteFlags(word: u64): u64 {
  const top: u64 = 0x8080808080808080;
  const inverted = ~word;
  return ~(inverted | ((inverted & ~top) + ~top)) & top;
}

@inline function count<PCM>(lo: u64, hi: u64): u32 {
  if (isBoolean<PCM>())
    return u32((((railFlags(lo) >> 15) + (railFlags(hi) >> 15)) * 0x0001000100010001) >> 48);
  return u32((((whiteFlags(lo) >> 7) + (whiteFlags(hi) >> 7)) * 0x0101010101010101) >> 56);
}

@noinline function separate<PCM>(dst: usize, src: usize, groups: u32): u32 {
  const stride: usize = isBoolean<PCM>() ? 32 : 64;
  for (let i: u32 = 0; i < groups; ++i) {
    const read = src + usize(i) * stride, write = dst + (usize(i) << 4);
    const lo = pack<PCM, i32>(read), hi = pack<PCM, bool>(read);
    store<u64>(write, hi, 8);
    store<u64>(write, lo);
  }
  let hits: u32 = 0;
  for (let i: u32 = 0; i < groups; ++i) {
    const read = dst + (usize(i) << 4);
    hits += count<PCM>(load<u64>(read), load<u64>(read, 8));
  }
  return hits;
}

@inline function meter<PCM>(dst: usize, src: usize, blocks: u32): u32 {
  const stride: usize = isBoolean<PCM>() ? 32 : 64;
  const groups = blocks / u32(stride >> 4);
  const srcEnd = u64(src) + u64(groups) * u64(stride);
  const limit = u64(memory.size()) << 16;
  if (srcEnd <= limit && u64(dst) + (u64(groups) << 4) <= limit &&
      (dst <= src || srcEnd <= u64(dst))) {
    let hits: u32 = 0;
    for (let i: u32 = 0; i < groups; ++i) {
      const read = src + usize(i) * stride, write = dst + (usize(i) << 4);
      const lo = pack<PCM, i32>(read), hi = pack<PCM, bool>(read);
      store<u64>(write, hi, 8);
      store<u64>(write, lo);
      hits += count<PCM>(lo, hi);
    }
    return hits;
  }
  return separate<PCM>(dst, src, groups);
}

export function pcmWordMeter(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  return meter<bool>(dst, src, blocks);
}

export function lumaWordMeter(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  return meter<i32>(dst, src, blocks);
}
