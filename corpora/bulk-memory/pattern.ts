@inline function fits(dst: usize, blocks: u32): bool {
  return blocks >= 256 && blocks <= 0x0fffffff &&
    u64(dst) + (u64(blocks) << 4) <= (u64(memory.size()) << 16);
}

@inline function handFill(dst: usize, bytes: usize, value: v128): void {
  v128.store(dst, value);
  v128.store(dst, value, 16);
  v128.store(dst, value, 32);
  v128.store(dst, value, 48);
  let filled: usize = 64;
  while (filled < bytes) {
    const next = min(filled, bytes - filled);
    memory.copy(dst + filled, dst, next);
    filled += next;
  }
}

export function rgbaFill(dst: usize, src: usize, unused: usize, blocks: u32): usize {
  const rgba = i32x4.splat(load<i32>(src));
  if (HAND && fits(dst, blocks)) {
    handFill(dst, blocks << 4, rgba);
    return dst + (blocks << 4);
  }
  while (blocks--) {
    v128.store(dst, rgba);
    dst += 16;
  }
  return dst;
}

export function audioPattern(dst: usize, src: usize, unused: usize, blocks: u32): usize {
  const samples = i16x8(32767, -32768, 16384, -16384, 0, -1, 1, -100);
  if (HAND && fits(dst, blocks)) {
    handFill(dst, blocks << 4, samples);
    return dst + (blocks << 4);
  }
  while (blocks--) {
    v128.store(dst, samples);
    dst += 16;
  }
  return dst;
}

export function repeatRecord(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  const record = v128.load(src);
  if (HAND && fits(dst, blocks)) {
    handFill(dst, blocks << 4, record);
    return blocks;
  }
  let i: u32 = 0;
  for (; i < blocks; ++i) {
    v128.store(dst + (usize(i) << 4), record);
  }
  return i;
}

export function repeatRecordBack(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  const record = v128.load(src);
  if (HAND && fits(dst, blocks)) {
    handFill(dst, blocks << 4, record);
    return u32.MAX_VALUE;
  }
  while (blocks--) {
    v128.store(dst + (usize(blocks) << 4), record);
  }
  return blocks;
}
