import { write } from "../../assembly/v128/word-memory";

@inline function blend(a: u64, b: u64, laneOnes: u64): u64 {
  const mean = (a & b) + (((a ^ b) & ~laneOnes) >> 1);
  return (a | mean) - (((a ^ mean) & ~laneOnes) >> 1);
}

@inline function run(dst: usize, a: usize, b: usize, blocks: u32, laneOnes: u64): void {
  while (blocks--) {
    const aLo = load<u64>(a), aHi = load<u64>(a, 8);
    const bLo = load<u64>(b), bHi = load<u64>(b, 8);
    write(dst, blend(aLo, bLo, laneOnes), blend(aHi, bHi, laneOnes));
    dst += 16; a += 16; b += 16;
  }
}

export function lumaBlendQuarter(dst: usize, a: usize, b: usize, blocks: u32): void {
  run(dst, a, b, blocks, 0x0101010101010101);
}

export function lumaBlendQuarter16(dst: usize, a: usize, b: usize, blocks: u32): void {
  run(dst, a, b, blocks, 0x0001000100010001);
}
