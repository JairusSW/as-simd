import {
  PaletteID as width, entryWidth as bitsPerCode, paletteAddress as getMap,
  scanPacked as readChunk, widenTwo as pairBits,
} from "./palette-pairs-map";

@inline function expandPalette(dst: usize, src: usize, size: usize, mode: width): void {
  const lanes: i32 = bitsPerCode(mode);
  const stride: usize = usize(lanes >> 1);
  const map: usize = lanes < 16 ? getMap(mode) : 0;
  while (size >= 4) {
    const bits: u64 = readChunk(src, lanes);
    store<u64>(dst, pairBits(u32(bits), lanes, map));
    store<u64>(dst, pairBits(u32(bits) >> (2 * lanes), lanes, map), 8);
    src += stride;
    dst += 16;
    size -= 4;
  }
}

export function expand(dst: usize, src: usize, count: usize): void {
  expandPalette(dst, src, count, width.Palette);
}
