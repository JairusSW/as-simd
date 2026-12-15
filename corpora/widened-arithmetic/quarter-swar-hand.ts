import { write } from "../../assembly/v128/word-memory";

@inline function blend(a: u64, b: u64, laneOnes: u64, sign: u64): u64 {
  a ^= sign;
  b ^= sign;
  const half = ((a ^ b) & ~laneOnes) >> 1;
  const mean = BLEND_BIAS & 1 ? (a | b) - half : (a & b) + half;
  const delta = ((a ^ mean) & ~laneOnes) >> 1;
  return (BLEND_BIAS & 2 ? (a | mean) - delta : (a & mean) + delta) ^ sign;
}

@inline function run(dst: usize, a: usize, b: usize, blocks: u32, laneOnes: u64, sign: u64): void {
  while (blocks--) {
    const aLo = load<u64>(a), aHi = load<u64>(a, 8);
    const bLo = load<u64>(b), bHi = load<u64>(b, 8);
    write(dst, blend(aLo, bLo, laneOnes, sign), blend(aHi, bHi, laneOnes, sign));
    dst += 16; a += 16; b += 16;
  }
}

export function lumaBlendQuarter(dst: usize, a: usize, b: usize, blocks: u32): void {
  run(dst, a, b, blocks, 0x0101010101010101, BLEND_SIGNED ? 0x8080808080808080 : 0);
}

export function lumaBlendQuarter16(dst: usize, a: usize, b: usize, blocks: u32): void {
  run(dst, a, b, blocks, 0x0001000100010001, BLEND_SIGNED ? 0x8000800080008000 : 0);
}
