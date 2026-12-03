// The benchmark ABI specifies 16-byte blocks. Each iteration handles one word.
export function pcm16(dst: usize, p: usize, blocks: u32): void {
  let count = blocks << 3;
  while (count--) {
    const x = load<u16>(p);
    store<u16>(dst, (x << 8) | (x >> 8));
    p += 2; dst += 2;
  }
}
export function raster32(dst: usize, p: usize, blocks: u32): void {
  let count = blocks << 2;
  while (count--) {
    const x = load<u32>(p);
    const y = ((x >> 8) & 0x00ff00ff) | ((x & 0x00ff00ff) << 8);
    store<u32>(dst, rotl(y, 16));
    p += 4; dst += 4;
  }
}
export function words64(dst: usize, p: usize, blocks: u32): void {
  let count = blocks << 1;
  while (count--) {
    const x = load<u64>(p);
    const y = ((x >> 8) & 0x00ff00ff00ff00ff) | ((x & 0x00ff00ff00ff00ff) << 8);
    const z = ((y >> 16) & 0x0000ffff0000ffff) | ((y & 0x0000ffff0000ffff) << 16);
    store<u64>(dst, rotl(z, 32));
    p += 8; dst += 8;
  }
}
