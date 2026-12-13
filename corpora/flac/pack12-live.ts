export function packLive(p: usize, n: u32, out: usize, acc: u32, held: u32, wasted: u32): u32 {
  const width = 16 - wasted;
  for (let i: u32 = 0; i < n; i++) {
    acc = (acc << width) | (u32(load<u16>(p + 2 * i)) >> wasted);
    held += width;
    while (held >= 8) { held -= 8; store<u8>(out++, u8(acc >> held)); }
  }
  return acc;
}
