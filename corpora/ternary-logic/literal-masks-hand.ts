@inline function mix(a: v128, b: v128): v128 {
  return v128.bitselect(a, b, i32x4(0x00ff00ff, 0xff0000ff, 0x0f0ff0f0, 0x5555aaaa));
}

export function channelOverlay(dst: usize, left: usize, right: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, mix(v128.load(left), v128.load(right)));
    dst += 16;
    left += 16;
    right += 16;
  }
}

export function parityOverlay(dst: usize, left: usize, right: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(left), b = v128.load(right), old = v128.load(dst);
    v128.store(dst, v128.xor(old, mix(a, b)));
    dst += 16;
    left += 16;
    right += 16;
  }
}

export function protectedOverlay(dst: usize, left: usize, right: usize, blocks: u32): void {
  while (blocks--) {
    const a = v128.load(left), b = v128.load(right), old = v128.load(dst);
    v128.store(dst, mix(v128.or(a, old), b));
    dst += 16;
    left += 16;
    right += 16;
  }
}
