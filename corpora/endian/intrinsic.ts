// The benchmark ABI specifies 16-byte blocks. Each iteration handles one word.
export function pcm16(dst: usize, p: usize, blocks: u32): void {
  let count = blocks << 3;
  while (count--) {
    store<u16>(dst, bswap(load<u16>(p)));
    p += 2; dst += 2;
  }
}
export function raster32(dst: usize, p: usize, blocks: u32): void {
  let count = blocks << 2;
  while (count--) {
    store<u32>(dst, bswap(load<u32>(p)));
    p += 4; dst += 4;
  }
}
export function words64(dst: usize, p: usize, blocks: u32): void {
  let count = blocks << 1;
  while (count--) {
    store<u64>(dst, bswap(load<u64>(p)));
    p += 8; dst += 8;
  }
}
