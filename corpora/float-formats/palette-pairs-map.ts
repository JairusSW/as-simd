export enum FloatFormat {
  Palette,
}

@inline export function floatBits(format: FloatFormat): i32 {
  return 6;
}

export function smallFloatTable(format: FloatFormat): usize {
  switch (format) {
    case FloatFormat.Palette:
      return memory.data<u16>([
        0, 11, 22, 23, 34, 49, 157, 124, 222, 143, 51, 618, 734, 452, 51, 692,
        91, 324, 781, 104, 526, 176, 55, 83, 838, 204, 323, 608, 754, 863, 192, 12345,
      ]);
    default: unreachable();
  }
  return 0;
}

@inline export function lookupFloatBits(index: u32, lanes: i32, map: usize): u32 {
  const bit = 1 << (lanes - 1);
  const slot = index & (bit - 1);
  const high = (index & bit) << (32 - lanes);
  return (u32(load<u16>(map + 2 * usize(slot))) << 16) | high;
}

@inline export function loadFourCodes(input: usize, lanes: i32): u64 {
  if (lanes == 4) return load<u16>(input);
  if (lanes == 16) return load<u64>(input);
  if (lanes == 8) return load<u32>(input);
  return u32(load<u16>(input)) | (u32(load<u8>(input, 2)) << 16);
}
