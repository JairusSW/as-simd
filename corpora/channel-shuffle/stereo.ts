export function splitStereo(left: usize, right: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const first = v128.load(a), second = v128.load(b);
    v128.store(left, i8x16.shuffle(first, second, 0,2,4,6,8,10,12,14,16,18,20,22,24,26,28,30));
    v128.store(right, v128.shuffle<u8>(first, second, 1,3,5,7,9,11,13,15,17,19,21,23,25,27,29,31));
    left += 16; right += 16; a += 16; b += 16;
  }
}

export function splitStereoRightFirst(left: usize, right: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const first = v128.load(a);
    const second = v128.load(b);
    v128.store(right, i8x16.shuffle(first, second, 1,3,5,7,9,11,13,15,17,19,21,23,25,27,29,31));
    v128.store(left, v128.shuffle<i8>(first, second, 0,2,4,6,8,10,12,14,16,18,20,22,24,26,28,30));
    left += 16; right += 16; a += 16; b += 16;
  }
}
