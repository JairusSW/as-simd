// Keep both final induction variables and nonzero accumulators observable.
export function observed(dst: usize, src: usize, blocks: u32): void {
  let first: u32 = 13;
  let second: u32 = 17;
  let i: u32 = 0;
  for (; i < blocks; ++i) {
    const value = v128.load(src + (usize(i) << 4));
    first += popcnt(i8x16.bitmask(i8x16.lt_u(value, i8x16.splat(-128))));
  }
  let j: u32 = 0;
  for (; j < blocks; ++j) {
    const value = v128.load(src + (usize(j) << 4));
    second += popcnt(i8x16.bitmask(i8x16.eq(value, i8x16.splat(10))));
  }
  store<u32>(dst, first);
  store<u32>(dst, second, 4);
  store<u32>(dst, i + j, 8);
}

// The second pass reads a limit written by the first pass.
export function dependent(dst: usize, src: usize, blocks: u32): void {
  let hits: u32 = 0;
  let second: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const value = v128.load(src + (usize(i) << 4));
    hits += popcnt(i8x16.bitmask(i8x16.eq(value, i8x16.splat(10))));
  }
  for (let i: u32 = 0; i < min(hits, blocks); ++i) {
    const value = v128.load(src + (usize(i) << 4));
    second += popcnt(i8x16.bitmask(i8x16.eq(value, i8x16.splat(13))));
  }
  store<u32>(dst, hits);
  store<u32>(dst, second, 4);
}
