@inline function sample<T>(value: f32): u64 {
  if (isSigned<T>()) return u64(u16(min<i32>(32767, max<i32>(-32768, i32(nearest<f32>(value * 32768))))));
  if (sizeof<T>() == 1) return u64(min<i32>(255, max<i32>(0, i32(nearest<f32>(value * 255)))));
  return u64(min<i32>(65535, max<i32>(0, i32(value))));
}

@inline function word<T, High>(src: usize): u64 {
  const offset: usize = isBoolean<High>() ? 32 / sizeof<T>() : 0;
  if (sizeof<T>() == 1)
    return sample<T>(load<f32>(src, offset)) | (sample<T>(load<f32>(src, offset + 4)) << 8) |
      (sample<T>(load<f32>(src, offset + 8)) << 16) | (sample<T>(load<f32>(src, offset + 12)) << 24) |
      (sample<T>(load<f32>(src, offset + 16)) << 32) | (sample<T>(load<f32>(src, offset + 20)) << 40) |
      (sample<T>(load<f32>(src, offset + 24)) << 48) | (sample<T>(load<f32>(src, offset + 28)) << 56);
  return sample<T>(load<f32>(src, offset)) | (sample<T>(load<f32>(src, offset + 4)) << 16) |
    (sample<T>(load<f32>(src, offset + 8)) << 32) | (sample<T>(load<f32>(src, offset + 12)) << 48);
}

@inline function convert<T>(dst: usize, src: usize, blocks: u32): void {
  const step = u32(4 / sizeof<T>());
  while (blocks >= step) {
    const lo = word<T, i32>(src), hi = word<T, bool>(src);
    store<u64>(dst, hi, 8);
    store<u64>(dst, lo);
    src += 16 * step;
    dst += 16;
    blocks -= step;
  }
}

export function audioPCM16(dst: usize, src: usize, unused: usize, blocks: u32): void {
  convert<i16>(dst, src, blocks);
}

export function lumaBytes(dst: usize, src: usize, unused: usize, blocks: u32): void {
  convert<u8>(dst, src, blocks);
}

export function depthU16(dst: usize, src: usize, unused: usize, blocks: u32): void {
  convert<u16>(dst, src, blocks);
}
