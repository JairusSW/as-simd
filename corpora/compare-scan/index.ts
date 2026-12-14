// Each vector iteration compares complete blocks. The caller supplies the
// complete-block length. The return value is the common prefix in bytes.
@inline function equalVector(a: usize, b: usize, i: usize): v128 {
  return v128.xor(v128.load(a + i), v128.load(b + i));
}

@inline function skipEqualGroups(a: usize, b: usize, bytes: usize): usize {
  const limit = u64(memory.size()) << 16;
  if (bytes < 64 || u64(a) + bytes > limit || u64(b) + bytes > limit) return 0;
  let i: usize = 0;
  while (i <= bytes - 64) {
    const first = v128.or(equalVector(a, b, i), equalVector(a, b, i + 16));
    const second = v128.or(equalVector(a, b, i + 32), equalVector(a, b, i + 48));
    if (v128.any_true(v128.or(first, second))) break;
    i += 64;
  }
  return i;
}

export function commonPrefix(_: usize, a: usize, b: usize, bytes: usize): usize {
  let offset: usize = isDefined(COMPARE_HAND) ? skipEqualGroups(a, b, bytes) : 0;
  while (offset < bytes) {
    if (isDefined(COMPARE_ALL_TRUE)) {
      const left = v128.load(a + offset), right = v128.load(b + offset);
      if (!i8x16.all_true(i8x16.eq(left, right))) return offset + ctz(i8x16.bitmask(i8x16.ne(left, right)));
    } else {
      const different = i8x16.bitmask(i8x16.ne(v128.load(a + offset), v128.load(b + offset)));
      if (different) return offset + ctz(different);
    }
    offset += 16;
  }
  return bytes;
}

// UTF-16 little-endian words can begin at a byte-unaligned address.
export function commonUtf16(_: usize, a: usize, b: usize, bytes: usize): usize {
  const start = a;
  const end = a + bytes;
  if (isDefined(COMPARE_HAND) && end >= start) {
    const prefix = skipEqualGroups(a, b, bytes);
    a += prefix;
    b += prefix;
  }
  while (a < end) {
    if (isDefined(COMPARE_ALL_TRUE)) {
      const left = v128.load(a), right = v128.load(b);
      if (!i16x8.all_true(i16x8.eq(left, right))) return a - start + (ctz(i16x8.bitmask(i16x8.ne(left, right))) << 1);
    } else {
      const different = i16x8.bitmask(i16x8.ne(v128.load(a), v128.load(b)));
      if (different) return a - start + (ctz(different) << 1);
    }
    a += 16;
    b += 16;
  }
  return bytes;
}

// Search for the end of an unchanged record run. Neither matching data nor
// a mismatch offset within the changed record needs to be retained.
export function unchangedRecords(_: usize, a: usize, b: usize, bytes: usize): usize {
  const start = a;
  const end = a + bytes;
  if (isDefined(COMPARE_HAND) && end >= start) {
    const prefix = skipEqualGroups(a, b, bytes);
    a += prefix;
    b += prefix;
  }
  while (a < end) {
    if (isDefined(COMPARE_ALL_TRUE)) {
      if (!i32x4.all_true(i32x4.eq(v128.load(a), v128.load(b)))) return a - start;
    } else if (v128.any_true(v128.xor(v128.load(a), v128.load(b)))) return a - start;
    a += 16;
    b += 16;
  }
  return bytes;
}
