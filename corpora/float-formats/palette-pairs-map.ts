export enum PaletteID {
  Palette,
}

@inline export function entryWidth(format: PaletteID): i32 {
  return 6;
}

export function paletteAddress(format: PaletteID): usize {
  switch (format) {
    case PaletteID.Palette:
      return memory.data<u16>([
        0, 11, 22, 23, 34, 49, 157, 124, 222, 143, 51, 618, 734, 452, 51, 692,
        91, 324, 781, 104, 526, 176, 55, 83, 838, 204, 323, 608, 754, 863, 192, 12345,
      ]);
    default: unreachable();
  }
  return 0;
}

@inline function expandHalfword(index: u32, lanes: i32, map: usize): u32 {
  const bit = 1 << (lanes - 1);
  const slot = index & (bit - 1);
  const high = (index & bit) << (32 - lanes);
  return (u32(load<u16>(map + 2 * usize(slot))) << 16) | high;
}

@inline export function scanPacked(input: usize, lanes: i32): u64 {
  if (lanes == 4) return load<u16>(input);
  if (lanes == 16) return load<u64>(input);
  if (lanes == 8) return load<u32>(input);
  return u32(load<u16>(input)) | (u32(load<u8>(input, 2)) << 16);
}

@inline export function widenTwo(word: u32, lanes: i32, map: usize): u64 {
  const first = expandHalfword(word, lanes, map);
  const second = expandHalfword(word >> lanes, lanes, map);
  return u64(first) | (u64(second) << 32);
}
