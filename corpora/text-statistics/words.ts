@inline function equal(bytes: v128, byte: i8): i32 {
  return i8x16.bitmask(i8x16.eq(bytes, i8x16.splat(byte)));
}

@inline function less(bytes: v128, byte: i8): i32 {
  return i8x16.bitmask(i8x16.lt_u(bytes, i8x16.splat(byte)));
}

@inline function greaterOrEqual(bytes: v128, byte: i8): i32 {
  return i8x16.bitmask(i8x16.ge_u(bytes, i8x16.splat(byte)));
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
  for (let i: u32 = 0; i < blocks; ++i) {
    const ptr = src + (usize(i) << 4);
    const bytes = v128.load(ptr);
    escaped += popcnt(less(bytes, 32) | equal(bytes, 34) | equal(bytes, 92));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const ptr = src + (usize(i) << 4);
    const bytes = v128.load(ptr);
    spaces += popcnt(equal(bytes, 9) | equal(bytes, 10) | equal(bytes, 13) | equal(bytes, 32));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const ptr = src + (usize(i) << 4);
    const bytes = v128.load(ptr);
    continuation += popcnt(greaterOrEqual(bytes, -128) & less(bytes, -64));
  }
  write(dst, escaped, spaces, (blocks << 4) - continuation);
}

export function summarizeCsv(dst: usize, src: usize, blocks: u32): void {
  let quotes: u32 = 0;
  let separators: u32 = 0;
  let breaks: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const ptr = src + (usize(i) << 4);
    const bytes = v128.load(ptr);
    quotes += popcnt(equal(bytes, 34));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const ptr = src + (usize(i) << 4);
    const bytes = v128.load(ptr);
    separators += popcnt(equal(bytes, 10) | equal(bytes, 13) | equal(bytes, 44));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const ptr = src + (usize(i) << 4);
    const bytes = v128.load(ptr);
    breaks += popcnt(equal(bytes, 10) | equal(bytes, 13));
  }
  write(dst, quotes, separators, breaks);
}
