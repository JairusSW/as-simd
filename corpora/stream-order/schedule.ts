// The build specializes this schedule for each original buffer operation.
import { value, ordered, readsB, lookahead } from "./operation";

export function schedule(dst: usize, a: usize, b: usize, blocks: u32): void {
  const span = u64(blocks) << 4;
  const dstEnd = u64(dst) + span;
  const aEnd = u64(a) + span + lookahead;
  const bEnd = u64(b) + span;
  const limit = u64(memory.size()) << 16;
  if (dstEnd > limit || aEnd > limit || (u64(dst) < aEnd && u64(a) < dstEnd)
      || (readsB && (bEnd > limit || (u64(dst) < bEnd && u64(b) < dstEnd)))) {
    ordered(dst, a, b, blocks);
    return;
  }
  while (blocks >= 4) {
    const v0 = value(dst, a, b);
    const v1 = value(dst + 16, a + 16, b + 16);
    const v2 = value(dst + 32, a + 32, b + 32);
    const v3 = value(dst + 48, a + 48, b + 48);
    v128.store(dst, v0);
    v128.store(dst + 16, v1);
    v128.store(dst + 32, v2);
    v128.store(dst + 48, v3);
    dst += 64;
    a += 64;
    b += 64;
    blocks -= 4;
  }
  ordered(dst, a, b, blocks);
}
