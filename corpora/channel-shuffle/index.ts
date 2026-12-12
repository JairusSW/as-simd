export function interleaveLow(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const left = v128.load(a), right = v128.load(b);
    v128.store(dst, i8x16.shuffle(left, right, 0,16,1,17,2,18,3,19,4,20,5,21,6,22,7,23));
    dst += 16; a += 16; b += 16;
  }
}

export function interleaveHigh(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const left = v128.load(a), right = v128.load(b);
    v128.store(dst, v128.shuffle<i8>(left, right, 8,24,9,25,10,26,11,27,12,28,13,29,14,30,15,31));
    dst += 16; a += 16; b += 16;
  }
}

export function extractStereoRight(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const first = v128.load(a), second = v128.load(b);
    v128.store(dst, i8x16.shuffle(first, second, 1,3,5,7,9,11,13,15,17,19,21,23,25,27,29,31));
    dst += 16; a += 16; b += 16;
  }
}

export function splitRedGreen(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const first = v128.load(a), second = v128.load(b);
    v128.store(dst, v128.shuffle<u8>(first, second, 0,4,8,12,16,20,24,28,1,5,9,13,17,21,25,29));
    dst += 16; a += 16; b += 16;
  }
}
