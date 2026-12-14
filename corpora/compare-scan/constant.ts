@inline function space(): v128 { return i16x8.splat(32); }

@inline function skipGroups(start: usize, bytes: usize, pattern: v128): usize {
  const end = u64(start) + bytes;
  if (bytes < 64 || end >= 0x100000000 || end > (u64(memory.size()) << 16)) return start;
  const limit = usize(end - 64);
  while (start <= limit) {
    const first = v128.or(v128.xor(v128.load(start), pattern), v128.xor(v128.load(start, 16), pattern));
    const next = v128.or(v128.xor(v128.load(start, 32), pattern), v128.xor(v128.load(start, 48), pattern));
    if (v128.any_true(v128.or(first, next))) break;
    start += 64;
  }
  return start;
}

// Find the first changed byte in a repeated 16-bit padding pattern.
export function commonPrefix(_: usize, a: usize, b: usize, bytes: usize): usize {
  const start = b, end = b + bytes;
  if (isDefined(COMPARE_HAND)) b = skipGroups(b, bytes, space());
  while (b + 16 <= end) {
    const mismatch = i8x16.bitmask(i8x16.ne(v128.load(b), space()));
    if (mismatch) return b - start + ctz(mismatch);
    b += 16;
  }
  while (b < end && load<u8>(b) == u8(((b - start) & 1) == 0 ? 32 : 0)) ++b;
  return b - start;
}

// Scan indentation using the short-circuit guard from the JSON cursor.
export function commonUtf16(_: usize, a: usize, b: usize, bytes: usize): usize {
  const start = b, end = b + bytes;
  if (isDefined(COMPARE_HAND)) b = skipGroups(b, bytes, space());
  while (b + 16 <= end && !v128.any_true(v128.xor(v128.load(b), space()))) b += 16;
  while (b + 2 <= end && load<u16>(b) == 32) b += 2;
  return b - start;
}

// Find the first record that differs from the caller's repeated template.
export function unchangedRecords(_: usize, a: usize, b: usize, bytes: usize): usize {
  const start = b, end = b + bytes, pattern = v128.load(a);
  if (isDefined(COMPARE_HAND)) b = skipGroups(b, bytes, pattern);
  while (b < end) {
    if (!i32x4.all_true(i32x4.eq(pattern, v128.load(b)))) return b - start;
    b += 16;
  }
  return bytes;
}
