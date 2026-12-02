export function copy(dst: usize, src: usize, blocks: u32): usize {
  for (let i: u32 = 0; i < blocks; ++i)
    v128.store(dst + (i << 4), v128.load(src + (i << 4)));
  return dst + (blocks << 4);
}

export function clear(dst: usize, blocks: i32): usize {
  for (let i = 0; i < blocks; ++i) v128.store(dst + usize(i) * 16, i8x16.splat(0));
  return dst + (usize(blocks) << 4);
}

export function fill(dst: usize, value: u8, blocks: u32): usize {
  for (let i: u32 = 0; i < blocks; ++i) v128.store(dst + 16 * i, i8x16.splat(value));
  return dst + (blocks << 4);
}
