@inline function groupBits(ptr: usize): v128 {
  return v128.or(v128.or(v128.load(ptr), v128.load(ptr, 16)),
    v128.or(v128.load(ptr, 32), v128.load(ptr, 48)));
}

@inline function handPrefix(start: usize, bytes: usize, mask: v128): usize {
  const end = u64(start) + bytes;
  if (bytes < 64 || end >= 0x100000000 || end > (u64(memory.size()) << 16)) return start;
  const limit = usize(end - 64);
  while (start <= limit && !v128.any_true(v128.and(groupBits(start), mask))) start += 64;
  return start;
}

// UTF-8 ASCII prefix, expressed as an early exit on the sign-bit mask.
export function commonPrefix(_: usize, a: usize, b: usize, bytes: usize): usize {
  const length = i32(bytes);
  let i = 0;
  if (isDefined(COMPARE_HAND) && length >= 0) i = i32(handPrefix(b, bytes, i8x16.splat(-128)) - b);
  while (i + 16 <= length) {
    const high = i8x16.bitmask(v128.load(b + i));
    if (high) return i + ctz(high);
    i += 16;
  }
  while (i < length && (load<u8>(b + i) & 0x80) == 0) ++i;
  return i;
}

// UTF-16 ASCII prefix, tested against every bit outside seven-bit ASCII.
export function commonUtf16(_: usize, a: usize, b: usize, bytes: usize): usize {
  const start = b, end = b + bytes, high = i16x8.splat(-128);
  if (isDefined(COMPARE_HAND)) b = handPrefix(b, bytes, high);
  while (b + 16 <= end && !v128.any_true(v128.and(high, v128.load(b)))) b += 16;
  while (b + 2 <= end && (load<u16>(b) & 0xff80) == 0) b += 2;
  return b - start;
}

// Find the first activity record with a byte's high-bit flag set.
export function unchangedRecords(_: usize, a: usize, b: usize, bytes: usize): usize {
  const start = b, end = b + bytes, flags = i8x16.splat(-128);
  if (isDefined(COMPARE_HAND)) b = handPrefix(b, bytes, flags);
  while (b < end) {
    if (v128.any_true(v128.and(v128.load(b), flags))) return b - start;
    b += 16;
  }
  return bytes;
}
