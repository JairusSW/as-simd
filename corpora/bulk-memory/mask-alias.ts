// The existing destination is the per-bit selection mask.
export function composite(dst: usize, foreground: usize, background: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.bitselect(v128.load(foreground), v128.load(background), v128.load(dst)));
    dst += 16;
    foreground += 16;
    background += 16;
  }
}

// Keep changed bits unless they are set in either exclusion mask.
export function maskedChange(dst: usize, before: usize, after: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.and(
      v128.xor(v128.load(before), v128.load(after)),
      v128.not(v128.or(v128.load(dst), v128.load(before))),
    ));
    dst += 16;
    before += 16;
    after += 16;
  }
}
