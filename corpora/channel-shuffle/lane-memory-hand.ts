export function rgbxToRgb(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const a = load<u64>(src);
    const b = load<u64>(src, 8);
    const first = (a & 0xffffff) | ((a >> 8) & 0xffffff000000);
    const next = (b & 0xffffff) | ((b >> 8) & 0xffffff000000);
    store<u64>(dst, first | (next << 48));
    store<u32>(dst, u32(next >> 16), 8);
    dst += 12;
    src += 16;
  }
}

export function rgbToRgbx(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const a = load<u64>(src);
    const b = u64(load<u32>(src, 8));
    const lo = (a & 0xffffff) | ((a << 8) & 0xffffff00000000);
    const last = (a >> 48) | (b << 16);
    const hi = (last & 0xffffff) | ((last << 8) & 0xffffff00000000);
    // Preserve a vector store's all-or-nothing bounds check.
    store<u64>(dst, hi, 8);
    store<u64>(dst, lo);
    dst += 16;
    src += 12;
  }
}
