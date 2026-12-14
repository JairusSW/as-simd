@inline function byteEvents(bytes: v128): v128 {
  return v128.or(i8x16.lt_u(bytes, i8x16.splat(32)),
    quoteEvents(bytes));
}

@inline function quoteEvents(bytes: v128): v128 {
  return v128.or(i8x16.eq(bytes, i8x16.splat(34)), i8x16.eq(bytes, i8x16.splat(92)));
}

@inline function wordEvents(code: v128): v128 {
  return v128.or(i16x8.lt_u(code, i16x8.splat(32)),
    v128.or(i16x8.eq(code, i16x8.splat(34)), i16x8.eq(code, i16x8.splat(92))));
}

@inline function narrowPair(ptr: usize): v128 {
  return byteEvents(i8x16.narrow_i16x8_s(v128.load(ptr), v128.load(ptr, 16)));
}

@inline function scanPlain(start: usize, bytes: usize, lane: i32): usize {
  const end = u64(start) + bytes;
  if (bytes < 64 || end >= 0x100000000 || end > (u64(memory.size()) << 16)) return start;
  const limit = usize(end - 64);
  while (start <= limit) {
    let events: v128;
    if (lane == 1) {
      events = v128.or(v128.or(quoteEvents(v128.load(start)), quoteEvents(v128.load(start, 16))),
        v128.or(quoteEvents(v128.load(start, 32)), quoteEvents(v128.load(start, 48))));
    } else if (lane == 2) events = v128.or(narrowPair(start), narrowPair(start + 32));
    else {
      events = v128.or(v128.or(wordEvents(v128.load(start)), wordEvents(v128.load(start, 16))),
        v128.or(wordEvents(v128.load(start, 32)), wordEvents(v128.load(start, 48))));
    }
    if (v128.any_true(events)) break;
    start += 64;
  }
  return start;
}

@inline function isEvent(value: u32): bool { return value < 32 || value == 34 || value == 92; }

export function commonPrefix(_: usize, a: usize, ptr: usize, bytes: usize): usize {
  const start = ptr, end = ptr + bytes;
  if (isDefined(COMPARE_HAND)) ptr = scanPlain(ptr, bytes, 1);
  while (ptr + 16 <= end) {
    const mask = i8x16.bitmask(quoteEvents(v128.load(ptr)));
    if (mask) return ptr - start + ctz(mask);
    ptr += 16;
  }
  while (ptr < end) {
    const value = load<u8>(ptr);
    if (value == 34 || value == 92) break;
    ++ptr;
  }
  return ptr - start;
}

// Same two-vector narrowing and event mask as the json-as string cursor.
export function commonUtf16(_: usize, a: usize, ptr: usize, bytes: usize): usize {
  const start = ptr, end = ptr + bytes;
  if (isDefined(COMPARE_HAND)) ptr = scanPlain(ptr, bytes, 2);
  let mask = 0;
  while (end - ptr >= 32) {
    if ((mask = i8x16.bitmask(narrowPair(ptr))) != 0) break;
    ptr += 32;
  }
  if (mask) return ptr - start + 2 * ctz(mask);
  while (ptr + 2 <= end && !isEvent(load<u16>(ptr))) ptr += 2;
  return ptr - start;
}

export function unchangedRecords(_: usize, a: usize, ptr: usize, bytes: usize): usize {
  const start = ptr, end = ptr + bytes;
  if (isDefined(COMPARE_HAND)) ptr = scanPlain(ptr, bytes, 16);
  while (ptr + 16 <= end) {
    if (v128.any_true(wordEvents(v128.load(ptr)))) return ptr - start;
    ptr += 16;
  }
  const tail = ptr;
  while (ptr + 2 <= end) {
    if (isEvent(load<u16>(ptr))) return tail - start;
    ptr += 2;
  }
  return bytes;
}
