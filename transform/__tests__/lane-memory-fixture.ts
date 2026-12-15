function address(base: usize, state: usize, bit: u8): usize {
  store<u8>(state, (load<u8>(state) << 1) ^ bit);
  return base;
}

export function laneWidths(dst: usize, src: usize, blocks: u32): void {
  if (blocks == 0) return;
  const state = dst + 32;
  let value = v128.load(address(src, state, 1));
  value = v128.load_lane<f64>(address(src, state, 0), value, 1, 8, 1);
  value = v128.load_lane<f32>(src, value, 1, 1, 1);
  value = v128.load16_lane(src, value, 1, 3, 1);
  value = v128.load8_lane(src, value, 1, 7);
  v128.store8_lane(address(dst, state, 1), value, 1, 1);
  v128.store16_lane(dst, value, 1, 3, 1);
  v128.store_lane<f32>(dst, value, 1, 5, 1);
  v128.store_lane<f64>(dst, value, 1, 9, 1);
}

export function twoSourceShuffle(dst: usize, src: usize, blocks: u32): void {
  if (!blocks) return;
  const a = v128.load(src), b = v128.load(src, 16);
  const packed = i8x16.shuffle(a, b, 0, 1, 2, 4, 5, 6, 16, 17, 18, 20, 21, 22, 0, 1, 2, 3);
  v128.store64_lane(dst, packed, 0);
  v128.store32_lane(dst, packed, 2, 8, 1);
}

export function shuffleEscapes(dst: usize, src: usize, blocks: u32): void {
  if (!blocks) return;
  const a = v128.load(src), b = v128.load(src, 16);
  const packed = i8x16.shuffle(a, b, 0, 1, 2, 4, 5, 6, 16, 17, 18, 20, 21, 22, 0, 1, 2, 3);
  v128.store64_lane(dst, packed, 0);
  v128.store(dst + 8, packed);
}

export function shuffleUnusedOperand(dst: usize, src: usize, blocks: u32): void {
  if (!blocks) return;
  const a = v128.load(src), b = v128.load(src, 16);
  const packed = i8x16.shuffle(a, b, 0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14, 16, 17, 18, 19);
  v128.store64_lane(dst, packed, 0);
  v128.store32_lane(dst, packed, 2, 8, 1);
}
