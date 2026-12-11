@inline function equal(bytes: v128, byte: i8): v128 {
  return i8x16.eq(bytes, i8x16.splat(byte));
}

@inline function escapes(bytes: v128): v128 {
  return v128.or(i8x16.lt_u(bytes, i8x16.splat(32)), v128.or(equal(bytes, 34), equal(bytes, 92)));
}

@inline function whitespace(bytes: v128): v128 {
  const line = v128.or(equal(bytes, 10), equal(bytes, 13));
  return v128.or(line, v128.or(equal(bytes, 32), equal(bytes, 9)));
}

@inline function continuations(bytes: v128): v128 {
  return equal(v128.and(bytes, i8x16.splat(-64)), -128);
}

@inline function packedContinuationCount(word: u64): i32 {
  return <i32>popcnt(word & ~(word << 1) & 0x8080808080808080);
}

@inline function hits(mask: v128): u32 {
  return popcnt(i8x16.bitmask(mask));
}

@inline function write(dst: usize, first: u32, second: u32, third: u32): void {
  store<u32>(dst, first);
  store<u32>(dst, second, 4);
  store<u32>(dst, third, 8);
}

export function summarizeJson(dst: usize, src: usize, blocks: u32): void {
  let escaped: u32 = 0;
  let spaces: u32 = 0;
  let continuation: u32 = 0;
  if (HAND != 0) {
    for (let i: u32 = 0; i < blocks; ++i) {
      const ptr = src + (usize(i) << 4);
      const bytes = v128.load(ptr);
      escaped += hits(escapes(bytes));
      spaces += hits(whitespace(bytes));
      if (HAND == 2) {
        continuation += packedContinuationCount(load<u64>(ptr)) +
          packedContinuationCount(load<u64>(ptr, 8));
      } else {
        continuation += hits(continuations(bytes));
      }
    }
  } else {
    for (let i: u32 = 0; i < blocks; ++i) {
      escaped += hits(escapes(v128.load(src + (usize(i) << 4))));
    }
    for (let i: u32 = 0; i < blocks; ++i) {
      spaces += hits(whitespace(v128.load(src + (usize(i) << 4))));
    }
    for (let i: u32 = 0; i < blocks; ++i) {
      continuation += hits(continuations(v128.load(src + (usize(i) << 4))));
    }
  }
  write(dst, escaped, spaces, (blocks << 4) - continuation);
}

export function summarizeCsv(dst: usize, src: usize, blocks: u32): void {
  let quotes: u32 = 0;
  let separators: u32 = 0;
  let breaks: u32 = 0;
  if (HAND != 0) {
    for (let i: u32 = 0; i < blocks; ++i) {
      const bytes = v128.load(src + (usize(i) << 4));
      const line = v128.or(equal(bytes, 10), equal(bytes, 13));
      quotes += hits(equal(bytes, 34));
      separators += hits(v128.or(line, equal(bytes, 44)));
      breaks += hits(line);
    }
  } else {
    for (let i: u32 = 0; i < blocks; ++i) {
      quotes += hits(equal(v128.load(src + (usize(i) << 4)), 34));
    }
    for (let i: u32 = 0; i < blocks; ++i) {
      const bytes = v128.load(src + (usize(i) << 4));
      separators += hits(v128.or(v128.or(equal(bytes, 10), equal(bytes, 13)), equal(bytes, 44)));
    }
    for (let i: u32 = 0; i < blocks; ++i) {
      const bytes = v128.load(src + (usize(i) << 4));
      breaks += hits(v128.or(equal(bytes, 10), equal(bytes, 13)));
    }
  }
  write(dst, quotes, separators, breaks);
}
