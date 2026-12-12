import { lane, q15Alternating, q15Broadcast, saturatingSigned } from "../../assembly/v128/word-memory";

@inline export function window(dst: usize, src: usize, blocks: u32, even: i32, mix: bool, odd: i32 = even): void {
  const limit = u64(memory.size()) << 16;
  const fits = u64(dst) + (u64(blocks) << 4) <= limit;
  while (blocks--) {
    const oldLo = mix ? load<u64>(dst) : 0;
    const oldHi = mix ? load<u64>(dst, 8) : 0;
    const srcLo = load<u64>(src), srcHi = load<u64>(src, 8);
    let lo = even === odd ? q15Broadcast(srcLo, srcHi, even) : q15Alternating(srcLo, srcHi, even, odd);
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
