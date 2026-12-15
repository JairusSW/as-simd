export function unmaskedChanges(dst: usize, before: usize, after: usize, maskA: usize, maskB: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.andnot(
      v128.xor(v128.load(before), v128.load(after)),
      v128.xor(v128.load(maskA), v128.load(maskB)),
    ));
    dst += 16;
    before += 16;
    after += 16;
    maskA += 16;
    maskB += 16;
  }
}

export function compositeChanges(dst: usize, a: usize, b: usize, maskA: usize, maskB: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    const mask = v128.not(v128.xor(v128.load(maskA + offset), v128.load(maskB + offset)));
    v128.store(dst + offset, v128.bitselect(v128.load(a + offset), v128.load(b + offset), mask));
  }
}
