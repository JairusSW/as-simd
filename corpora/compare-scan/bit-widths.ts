export function words(ptr: usize, end: usize): usize {
  const start = ptr;
  while (ptr + 16 <= end) {
    const flags = i16x8.bitmask(v128.load(ptr));
    if (flags) return ptr - start + ctz(flags) * 2;
    ptr += 16;
  }
  return end - start;
}

export function dwords(ptr: usize, end: usize): usize {
  const start = ptr;
  while (ptr + 16 <= end) {
    const flags = i32x4.bitmask(v128.load(ptr));
    if (flags) return ptr - start + ctz(flags) * 4;
    ptr += 16;
  }
  return end - start;
}

export function qwords(ptr: usize, end: usize): usize {
  const start = ptr;
  while (ptr + 16 <= end) {
    const flags = i64x2.bitmask(v128.load(ptr));
    if (flags) return ptr - start + ctz(flags) * 8;
    ptr += 16;
  }
  return end - start;
}

export function masked(ptr: usize, end: usize, mask: usize): usize {
  const start = ptr, pattern = v128.load(mask);
  while (ptr + 16 <= end) {
    const flags = i32x4.bitmask(v128.and(pattern, v128.load(ptr)));
    if (flags) return ptr - start + ctz(flags) * 4;
    ptr += 16;
  }
  return end - start;
}

export function asciiBlocks(ptr: usize, end: usize): usize {
  const start = ptr;
  while (ptr + 16 <= end) {
    if (v128.any_true(i8x16.lt_s(v128.load(ptr), i8x16.splat(0)))) return ptr - start;
    ptr += 16;
  }
  return end - start;
}

export function signedWords(ptr: usize, end: usize): usize {
  const start = ptr;
  while (ptr + 16 <= end) {
    const flags = i32x4.bitmask(i16x8.ge_s(i16x8.splat(-1), v128.load(ptr)));
    if (flags) return ptr - start + ctz(flags) * 4;
    ptr += 16;
  }
  return end - start;
}

export function signedQwords(ptr: usize, end: usize): usize {
  const start = ptr;
  while (ptr + 16 <= end) {
    const flags = i16x8.bitmask(i64x2.gt_s(i64x2.splat(0), v128.load(ptr)));
    if (flags) return ptr - start + ctz(flags) * 2;
    ptr += 16;
  }
  return end - start;
}
