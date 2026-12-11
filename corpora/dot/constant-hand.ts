const EVEN: u64 = 0x00ff00ff00ff00ff;
const SIGN: u64 = 0x8080808080808080;

@inline function unbias16(value: u64, bias: u64): u64 {
  const high: u64 = 0x8000800080008000;
  return ((value | high) - bias) ^ (~value & high);
}

@inline function pairs(x: u64, mode: i32, upper: bool): u64 {
  if (mode == 3) return (x & EVEN) * 24 + ((x >> 8) & EVEN) * 39;
  const value = x ^ SIGN;
  const even = value & EVEN;
  const odd = (value >> 8) & EVEN;
  if (mode == 0) return unbias16(even * 64 + odd * 63, 0x3f803f803f803f80);
  if (mode == 1) return unbias16((even + odd) * 11, 0x0b000b000b000b00);
  const first: u64 = 0x000000ff000000ff;
  const second: u64 = 0x00ff000000ff0000;
  if (upper) {
    const weighted = (even & first) * 5 + (odd & first) * 6 + (even & second) * 127;
    return unbias16(weighted, 0x3f8005803f800580);
  }
  const weighted = (odd & first) * 127 + (even & second) * 3 + (odd & second) * 4;
  return unbias16(weighted, 0x03803f8003803f80);
}

@inline function mapPairs(dst: usize, src: usize, blocks: u32, mode: i32): void {
  while (blocks--) {
    const low = pairs(load<u64>(src), mode, false);
    const high = pairs(load<u64>(src, 8), mode, true);
    store<u64>(dst, high, 8);
    store<u64>(dst, low);
    dst += 16; src += 16;
  }
}

export function stereoPairs(dst: usize, src: usize, unused: usize, blocks: u32): void {
  mapPairs(dst, src, blocks, 0);
}
export function adjacentContrast(dst: usize, src: usize, unused: usize, blocks: u32): void {
  mapPairs(dst, src, blocks, 1);
}
export function asymmetricPairs(dst: usize, src: usize, unused: usize, blocks: u32): void {
  mapPairs(dst, src, blocks, 2);
}
export function unsignedPairs(dst: usize, src: usize, unused: usize, blocks: u32): void {
  mapPairs(dst, src, blocks, 3);
}

@inline function fourTaps(x: u64, acc: u64): u64 {
  const mask: u64 = 0x000000ff000000ff;
  const value = x ^ SIGN;
  const center = ((value >> 8) & mask) + ((value >> 16) & mask);
  const edge = (value & mask) + ((value >> 24) & mask);
  const high: u64 = 0x8000000080000000;
  const dot = (((center * 3 + edge) | high) - 0x0000040000000400) ^ high;
  return u64(u32(dot) + u32(acc)) | (((dot >> 32) + (acc >> 32)) << 32);
}

export function accumulateFourTaps(dst: usize, src: usize, acc: usize, blocks: u32): void {
  while (blocks--) {
    const low = fourTaps(load<u64>(src), load<u64>(acc));
    const high = fourTaps(load<u64>(src, 8), load<u64>(acc, 8));
    store<u64>(dst, high, 8);
    store<u64>(dst, low);
    dst += 16; src += 16; acc += 16;
  }
}
