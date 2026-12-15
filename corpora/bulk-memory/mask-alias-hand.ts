import { composite as compositeLoop, maskedChange as maskedChangeLoop } from "./mask-alias";

function equalSpan(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  if (a != b || blocks < 64 || blocks >= 0x10000000) return 0;
  const bytes = blocks << 4;
  const limit = u64(memory.size()) << 16;
  return u64(dst) + bytes <= limit && u64(a) + bytes <= limit ? bytes : 0;
}

export function composite(dst: usize, foreground: usize, background: usize, blocks: u32): void {
  const bytes = equalSpan(dst, foreground, background, blocks);
  if (bytes && (dst <= foreground || dst - foreground >= bytes)) {
    if (dst != foreground) memory.copy(dst, foreground, bytes);
    return;
  }
  compositeLoop(dst, foreground, background, blocks);
}

export function maskedChange(dst: usize, before: usize, after: usize, blocks: u32): void {
  const bytes = equalSpan(dst, before, after, blocks);
  if (bytes) {
    memory.fill(dst, 0, bytes);
    return;
  }
  maskedChangeLoop(dst, before, after, blocks);
}
