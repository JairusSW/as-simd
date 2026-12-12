import { lane, gatherNarrow32, gatherShiftedNarrow32, narrowPacked32, unbiasDotOffset } from "../../assembly/v128/word-memory";

@inline function roundStereo(word: u64): u64 {
  const input = word ^ 0x8000800080008000;
  const mask: u64 = 0x0000ffff0000ffff;
  const sum = ((input & mask) + ((input >> 16) & mask)) << 14;
  const dot = unbiasDotOffset(sum, 0x3fffc0003fffc000);
  if (isDefined(NARROW_SHIFTS) && NARROW_SHIFTS) return dot;
  return u64(u32(i32(u32(dot)) >> 15)) | (u64(u32(i32(u32(dot >> 32)) >> 15)) << 32);
}

@inline function narrowBuffer(dst: usize, a: usize, b: usize, blocks: u32, kind: i32): void {
  const limit = u64(memory.size()) << 16;
  const fits = u64(dst) + (u64(blocks) << 4) <= limit;
  while (blocks--) {
    const aLo = load<u64>(a);
    const aHi = load<u64>(a, 8);
    const bLo = load<u64>(b);
    const bHi = load<u64>(b, 8);
    let lo: u64;
    if (kind == 0) lo = narrowPacked32<i32>(aLo, aHi, bLo, bHi);
    else if (kind == 1) lo = narrowPacked32<bool>(aLo, aHi, bLo, bHi);
    else if (kind == 2) lo = gatherNarrow32(aLo >> 16, aHi >> 16, bLo >> 16, bHi >> 16);
    else if (isDefined(NARROW_SHIFTS) && NARROW_SHIFTS) {
      lo = gatherShiftedNarrow32(roundStereo(aLo), roundStereo(aHi), roundStereo(bLo), roundStereo(bHi), 15, 15);
    } else lo = narrowPacked32<i32>(roundStereo(aLo), roundStereo(aHi), roundStereo(bLo), roundStereo(bHi));
    const hi = lane.take_hi();
    if (!fits && u64(dst) + 16 > limit) unreachable();
    store<u64>(dst, lo);
    store<u64>(dst, hi, 8);
    dst += 16; a += 16; b += 16;
  }
}

export function clipPcm(dst: usize, first: usize, second: usize, blocks: u32): void {
  narrowBuffer(dst, first, second, blocks, 0);
}

export function clipColor(dst: usize, first: usize, second: usize, blocks: u32): void {
  narrowBuffer(dst, first, second, blocks, 1);
}

export function pcmShift16(dst: usize, first: usize, second: usize, blocks: u32): void {
  narrowBuffer(dst, first, second, blocks, 2);
}

export function stereoRound(dst: usize, first: usize, second: usize, blocks: u32): void {
  narrowBuffer(dst, first, second, blocks, 3);
}
