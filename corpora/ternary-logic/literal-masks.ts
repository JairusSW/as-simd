export function channelOverlay(dst: usize, left: usize, right: usize, blocks: u32): void {
  while (blocks--) {
    const leftBits = v128.and(v128.load(left), i32x4(0x00ff00ff, 0xff0000ff, 0x0f0ff0f0, 0x5555aaaa));
    const rightBits = v128.and(v128.load(right), i32x4(0xff00ff00, 0x00ffff00, 0xf0f00f0f, 0xaaaa5555));
    v128.store(dst, v128.or(leftBits, rightBits));
    dst += 16;
    left += 16;
    right += 16;
  }
}

export function parityOverlay(dst: usize, left: usize, right: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(left), b = v128.load(right), old = v128.load(dst);
    const leftBits = v128.and(v128.xor(old, a), i32x4(0x00ff00ff, 0xff0000ff, 0x0f0ff0f0, 0x5555aaaa));
    const rightBits = v128.and(v128.xor(old, b), i32x4(0xff00ff00, 0x00ffff00, 0xf0f00f0f, 0xaaaa5555));
    v128.store(dst, v128.or(leftBits, rightBits));
    dst += 16;
    left += 16;
    right += 16;
  }
}

export function protectedOverlay(dst: usize, left: usize, right: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(left), b = v128.load(right), old = v128.load(dst);
    const leftBits = v128.and(v128.or(a, old), i32x4(0x00ff00ff, 0xff0000ff, 0x0f0ff0f0, 0x5555aaaa));
    const rightBits = v128.and(b, i32x4(0xff00ff00, 0x00ffff00, 0xf0f00f0f, 0xaaaa5555));
    v128.store(dst, v128.or(leftBits, rightBits));
    dst += 16;
    left += 16;
    right += 16;
  }
}
