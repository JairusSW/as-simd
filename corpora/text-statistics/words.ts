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
    const ptr1 = src + (usize(i) << 4);
    const bytes1 = v128.load(ptr1);
    escaped += popcnt(less(bytes1, 32) | equal(bytes1, 34) | equal(bytes1, 92));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const ptr2 = src + (usize(i) << 4);
    const bytes2 = v128.load(ptr2);
    spaces += popcnt(equal(bytes2, 9) | equal(bytes2, 10) | equal(bytes2, 13) | equal(bytes2, 32));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const ptr0 = src + (usize(i) << 4);
    const bytes0 = v128.load(ptr0);
    continuation += popcnt(greaterOrEqual(bytes0, -128) & less(bytes0, -64));
  }
  write(dst, escaped, spaces, (blocks << 4) - continuation);
}

export function summarizeCsv(dst: usize, src: usize, blocks: u32): void {
  let quotes: u32 = 0;
  let separators: u32 = 0;
  let breaks: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const ptr1 = src + (usize(i) << 4);
    const bytes1 = v128.load(ptr1);
    quotes += popcnt(equal(bytes1, 34));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const ptr2 = src + (usize(i) << 4);
    const bytes2 = v128.load(ptr2);
    separators += popcnt(equal(bytes2, 10) | equal(bytes2, 13) | equal(bytes2, 44));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const ptr0 = src + (usize(i) << 4);
    const bytes0 = v128.load(ptr0);
    breaks += popcnt(equal(bytes0, 10) | equal(bytes0, 13));
  }
  write(dst, quotes, separators, breaks);
}
