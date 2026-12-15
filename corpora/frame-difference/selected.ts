// Select the subtract direction in the source and keep the full unsigned lane.

export function residualU8(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset = i << 4;
    const x = v128.load(a + offset), y = v128.load(b + offset);
    v128.store(dst + offset, v128.bitselect(i8x16.sub(y, x), i8x16.sub(x, y), i8x16.lt_u(x, y)));
  }
}

export function residualI8(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset = i << 4;
    const x = v128.load(a + offset), y = v128.load(b + offset);
    v128.store(dst + offset, v128.bitselect(i8x16.sub(y, x), i8x16.sub(x, y), i8x16.le_s(x, y)));
  }
}

export function residualU16(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset = i << 4;
    const x = v128.load(a + offset), y = v128.load(b + offset);
    v128.store(dst + offset, v128.bitselect(i16x8.sub(x, y), i16x8.sub(y, x), i16x8.ge_u(x, y)));
  }
}

export function residualI16(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset = i << 4;
    const x = v128.load(a + offset), y = v128.load(b + offset);
    v128.store(dst + offset, v128.bitselect(i16x8.sub(x, y), i16x8.sub(y, x), i16x8.ge_s(x, y)));
  }
}

export function residualU32(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset = i << 4;
    const x = v128.load(a + offset), y = v128.load(b + offset);
    v128.store(dst + offset, v128.bitselect(v128.sub<u32>(x, y), v128.sub<u32>(y, x), v128.gt<u32>(x, y)));
  }
}

export function residualI32(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset = i << 4;
    const x = v128.load(a + offset), y = v128.load(b + offset);
    v128.store(dst + offset, i32x4.sub(i32x4.max_s(x, y), i32x4.min_s(x, y)));
  }
}
