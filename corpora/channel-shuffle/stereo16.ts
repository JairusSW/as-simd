export function splitStereo(left: usize, right: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const first = v128.load(a), second = v128.load(b, 16);
    v128.store(left, i16x8.shuffle(first, second, 0,2,4,6,8,10,12,14));
    v128.store(right, v128.shuffle<u16>(first, second, 1,3,5,7,9,11,13,15));
    left += 16; right += 16; a += 16; b += 16;
  }
}

export function splitStereoRightFirst(left: usize, right: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const first = v128.load(a, 16);
    const second = v128.load(b);
    v128.store(right, v128.shuffle<i16>(first, second, 1,3,5,7,9,11,13,15));
    v128.store(left, i16x8.shuffle(first, second, 0,2,4,6,8,10,12,14));
    left += 16; right += 16; a += 16; b += 16;
  }
}
