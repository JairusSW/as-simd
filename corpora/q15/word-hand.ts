import { lane, q15Broadcast, saturatingSigned } from "../../assembly/v128/word-memory";

@inline function window(dst: usize, src: usize, blocks: u32, gain: i32, mix: bool): void {
  const limit = u64(memory.size()) << 16;
  const fits = u64(dst) + (u64(blocks) << 4) <= limit;
  while (blocks--) {
    const oldLo = mix ? load<u64>(dst) : 0;
    const oldHi = mix ? load<u64>(dst, 8) : 0;
    let lo = q15Broadcast(load<u64>(src), load<u64>(src, 8), gain);
    let hi = lane.take_hi();
    if (mix) {
      lo = saturatingSigned<i16, i32, i32>(oldLo, oldHi, lo, hi);
      hi = lane.take_hi();
    }
    if (!fits && u64(dst) + 16 > limit) unreachable();
    store<u64>(dst, lo);
    store<u64>(dst, hi, 8);
    dst += 16; src += 16;
  }
}

export function windowPositive(dst: usize, src: usize, unused: usize, blocks: u32): void {
  window(dst, src, blocks, 21357, false);
}

export function windowNegative(dst: usize, src: usize, unused: usize, blocks: u32): void {
  window(dst, src, blocks, -12345, false);
}

export function phaseReverse(dst: usize, src: usize, unused: usize, blocks: u32): void {
  window(dst, src, blocks, -32768, false);
}

export function mixWindow(dst: usize, src: usize, unused: usize, blocks: u32): void {
  window(dst, src, blocks, 24576, true);
}
