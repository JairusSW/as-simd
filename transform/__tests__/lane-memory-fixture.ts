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
