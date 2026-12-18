// Upper halfwords of a custom signed 4-bit palette.
@inline export function paletteBits(code: u32): u32 {
  const slot = (code & 7) << 3;
  const low = u32(0x4cba983276541200 >> slot) & 255;
  const high = u32(0x433f453641404200 >> slot) & 255;
  return (code & 8) << 28 | high << 24 | low << 16;
}
