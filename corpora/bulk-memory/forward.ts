export function copyCursor(dst: usize, src: usize, blocks: u32): u32 {
  while (blocks--) {
    v128.store(dst, v128.load(src));
    src += 16;
    dst += 16;
  }
  return blocks;
}

export function copyIndexed(dst: usize, src: usize, begin: u32, end: u32): u32 {
  let i: u32 = begin;
  for (; i < end; ++i) {
    v128.store(dst + (usize(i) << 4), v128.load(src + (usize(i) << 4)));
  }
  return i;
}

export function copyRemaining(dst: usize, src: usize, begin: u32, length: u32): u32 {
  if (begin <= length) {
    const end: u32 = length;
    let i: u32 = begin;
    while (end - i >= 16) {
      v128.store(dst + i, v128.load(src + i));
      i += 16;
    }
    return i;
  }
  return begin;
}

export function fillCursor(dst: usize, byte: u8, blocks: u32): usize {
  while (blocks--) {
    v128.store(dst, i8x16.splat(byte));
    dst += 16;
  }
  return dst;
}
