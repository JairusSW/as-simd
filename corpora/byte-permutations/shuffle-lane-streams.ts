// Exercise the same byte planner through wider lane overloads and indexed
// addressing without requiring unrelated indexed stream optimizations.
export function swapPcmChannels(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, i16x8.shuffle(x, x, 1, 0, 3, 2, 5, 4, 7, 6));
    src += 16;
    dst += 16;
  }
}

export function swapPcmChannelsIndexed(dst: usize, src: usize, unused: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const x = v128.load(src + offset);
    v128.store(dst + offset, v128.shuffle<u16>(x, x, 1, 0, 3, 2, 5, 4, 7, 6));
  }
}

export function swapFloatChannels(dst: usize, src: usize, unused: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    v128.store(dst, f32x4.shuffle(x, x, 1, 0, 3, 2));
    src += 16;
    dst += 16;
  }
}
