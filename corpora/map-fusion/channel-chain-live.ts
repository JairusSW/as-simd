// Partial masks and nonzero constant shuffle lanes exercise the composed map
// independently of the benchmark. All loop indices remain live.
export function observeChannelMap(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  let first: usize = 3, second: usize = 5, third: usize = 7;
  let i: u32 = 0;
  for (; i < blocks; ++i) {
    first = usize(i) << 4;
    v128.store(dst + first, v128.xor(v128.load(src + first), i8x16.splat(53)));
  }
  let j: u32 = 0;
  for (; j < blocks; ++j) {
    second = usize(j) << 4;
    const value = i8x16.shuffle(v128.load(dst + second), i8x16.splat(64),
      3, 16, 0, 2, 7, 16, 4, 6, 11, 16, 8, 10, 15, 16, 12, 14);
    v128.store(dst + second, v128.andnot(value, i8x16.splat(16)));
  }
  let k: u32 = 0;
  for (; k < blocks; ++k) {
    third = usize(k) << 4;
    v128.store(dst + third, v128.or(i8x16.splat(4), v128.load(dst + third)));
  }
  return i * 11 + j * 7 + 3 * k + u32(first ^ (second << 4) ^ (third << 8));
}

// Combine cross-word routing, repeated sources, and partial masks.
export function crossWordChannelMap(dst: usize, src: usize, unused: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const pos = usize(i) << 4;
    const pixels = v128.load(src + pos);
    const routed = i8x16.shuffle(pixels, i8x16.splat(64),
      15, 12, 17, 3, 8, 4, 0, 9, 7, 8, 1, 9, 7, 16, 9, 0);
    v128.store(dst + pos, v128.andnot(routed, i16x8.splat(0x412)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const pos = usize(i) << 4;
    const source = v128.load(dst + pos);
    v128.store(dst + pos, i8x16.swizzle(source, i8x16(1,2,3,-1, 8,7,6,5, 0,8,8,8, 3,4,13,15)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const pos = usize(i) << 4;
    v128.store(dst + pos, v128.xor(i32x4.splat(0x05f0336c), v128.load(dst + pos)));
  }
}

// Constant output still requires the original load to trap if it crosses
// linear memory, even though no input byte contributes to the result.
export function constantChannelMap(dst: usize, src: usize, unused: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const pos = usize(i) << 4;
    v128.store(dst + pos, i8x16.swizzle(v128.load(src + pos), i8x16.splat(-1)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const pos = usize(i) << 4;
    v128.store(dst + pos, v128.not(v128.load(dst + pos)));
  }
}

export function typedChannelMap(dst: usize, src: usize, unused: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const pos = usize(i) << 4;
    const pixels = v128.load(src + pos);
    v128.store(dst + pos, v128.shuffle<u16>(pixels, pixels, 12, 2, 3, 14, 5, 1, 9, 7));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const pos = usize(i) << 4;
    const pixels = v128.load(dst + pos);
    const reordered = i32x4.shuffle(pixels, i32x4.splat(17), 2, 6, 1, 3);
    v128.store(dst + pos, v128.xor(reordered, v128.splat<u16>(0x2634)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const pos = usize(i) << 4;
    v128.store(dst + pos, v128.swizzle(v128.load(dst + pos),
      i8x16(12, 13, -1, 9, 1, 2, 3, 3, 15, 6, 10, 4, 11, 0, 14, 2)));
  }
}

// Adjacent byte-indexed passes over a selected range of pixels.
export function rangedByteChannelMap(dst: usize, src: usize, first: usize, end: usize): void {
  for (let pos: usize = first; pos < end; pos += 16) {
    v128.store(dst + pos, i8x16.swizzle(v128.load(src + pos),
      i8x16(3,3,3,-1, 7,7,7,-1, 11,11,11,-1, 15,15,15,-1)));
  }
  for (let pos: usize = first; pos < end; pos += 16) {
    v128.store(dst + pos, v128.not(v128.load(dst + pos)));
  }
}

// A block-indexed range may move the base pointers beyond memory32
// before address arithmetic wraps to the actual start of the range.
export function rangedBlockChannelMap(dst: usize, src: usize, first: i32, end: i32): void {
  for (let i: i32 = first; i < end; ++i) {
    const pos = usize(i) << 4;
    v128.store(dst + pos, i8x16.swizzle(v128.load(src + pos),
      i8x16(3,3,3,-1, 7,7,7,-1, 11,11,11,-1, 15,15,15,-1)));
  }
  for (let i: i32 = first; i < end; ++i) {
    const pos = usize(i) << 4;
    v128.store(dst + pos, v128.not(v128.load(dst + pos)));
  }
}
