import { FloatFormat, floatBits, smallFloatTable, lookupFloatBits, loadFourCodes } from "./palette-pairs-map";

@inline function decodePair(word: u32, lanes: i32, map: usize): u64 {
  const first = lookupFloatBits(word, lanes, map);
  const second = lookupFloatBits(word >> lanes, lanes, map);
  return u64(first) | (u64(second) << 32);
}

@inline function expandPalette(dst: usize, src: usize, count: usize, mode: FloatFormat, scaled: bool, factor: f32): void {
  const lanes = floatBits(mode);
  const stride = usize(lanes >> 1);
  if (ASC_FEATURE_SIMD) {
    unreachable();
  } else {
    const map = lanes < 16 ? smallFloatTable(mode) : 0;
    while (count >= 4) {
      const bits = loadFourCodes(src, lanes);
      if (scaled) {
        unreachable();
      } else if (lanes < 16) {
        store<u64>(dst, decodePair(u32(bits), lanes, map));
        store<u64>(dst, decodePair(u32(bits) >> (2 * lanes), lanes, map), 8);
      } else {
        unreachable();
      }
      src += stride;
      dst += 16;
      count -= 4;
    }
  }
}

export function expand(dst: usize, src: usize, count: usize): void {
  expandPalette(dst, src, count, FloatFormat.Palette, false, 1);
}
