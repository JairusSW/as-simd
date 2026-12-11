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

@inline function lineEnd(bytes: v128): v128 {
  return v128.or(equal(bytes, 10), equal(bytes, 13));
}

@inline function firstMask(bytes: v128, json: bool): v128 {
  return json ? escapes(bytes) : equal(bytes, 34);
}

@inline function secondMask(bytes: v128, json: bool): v128 {
  return json ? whitespace(bytes) : v128.or(lineEnd(bytes), equal(bytes, 44));
}

@inline function thirdMask(bytes: v128, json: bool): v128 {
  return json ? continuations(bytes) : lineEnd(bytes);
}

@inline function addFour(a: v128, b: v128, c: v128, d: v128): v128 {
  return i8x16.add(i8x16.add(a, b), i8x16.add(c, d));
}

@inline function sum(counts: v128): u32 {
  const widened = i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(counts));
  return i32x4.extract_lane(widened, 0) + i32x4.extract_lane(widened, 1) +
    i32x4.extract_lane(widened, 2) + i32x4.extract_lane(widened, 3);
}

@inline function handwrittenBatch(dst: usize, src: usize, blocks: u32, json: bool): void {
  let first: u32 = 0, second: u32 = 0, third: u32 = 0;
  const length = blocks << 4;
  while (blocks >= 128) {
    let x = i8x16.splat(0), y = i8x16.splat(0), z = i8x16.splat(0);
    for (let group = 0; group < 32; ++group) {
      const a = v128.load(src), b = v128.load(src + 16);
      const c = v128.load(src + 32), d = v128.load(src + 48);
      x = i8x16.sub(x, addFour(firstMask(a, json), firstMask(b, json), firstMask(c, json), firstMask(d, json)));
      y = i8x16.sub(y, addFour(secondMask(a, json), secondMask(b, json), secondMask(c, json), secondMask(d, json)));
      z = i8x16.sub(z, addFour(thirdMask(a, json), thirdMask(b, json), thirdMask(c, json), thirdMask(d, json)));
      src += 64;
    }
    first += sum(x);
    second += sum(y);
    third += sum(z);
    blocks -= 128;
  }
  while (blocks--) {
    const next = v128.load(src);
    first += hits(firstMask(next, json));
    second += hits(secondMask(next, json));
    third += hits(thirdMask(next, json));
    src += 16;
  }
  write(dst, first, second, json ? length - third : third);
}

export function summarizeJson(dst: usize, src: usize, blocks: u32): void {
  let escaped: u32 = 0;
  let spaces: u32 = 0;
  let continuation: u32 = 0;
  if (HAND == 3) {
    handwrittenBatch(dst, src, blocks, true);
    return;
  } else if (HAND != 0) {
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
  if (HAND == 3) {
    handwrittenBatch(dst, src, blocks, false);
    return;
  } else if (HAND != 0) {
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
