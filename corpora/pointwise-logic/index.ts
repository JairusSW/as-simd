export function xor3(dst: usize, a: usize, b: usize, c: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.xor(v128.xor(v128.load(a), v128.load(b)), v128.load(c)));
    dst += 16; a += 16; b += 16; c += 16;
  }
}
export function or3(dst: usize, a: usize, b: usize, c: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.or(v128.or(v128.load(a), v128.load(b)), v128.load(c)));
    dst += 16; a += 16; b += 16; c += 16;
  }
}
export function and3(dst: usize, a: usize, b: usize, c: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.and(v128.and(v128.load(a), v128.load(b)), v128.load(c)));
    dst += 16; a += 16; b += 16; c += 16;
  }
}
export function and_or(dst: usize, a: usize, b: usize, c: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.or(v128.and(v128.load(a), v128.load(b)), v128.load(c)));
    dst += 16; a += 16; b += 16; c += 16;
  }
}
export function xor_or(dst: usize, a: usize, b: usize, c: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.xor(v128.or(v128.load(a), v128.load(b)), v128.load(c)));
    dst += 16; a += 16; b += 16; c += 16;
  }
}
export function andnot_xor(dst: usize, a: usize, b: usize, c: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.xor(v128.andnot(v128.load(a), v128.load(b)), v128.load(c)));
    dst += 16; a += 16; b += 16; c += 16;
  }
}
export function bitselect(dst: usize, a: usize, b: usize, c: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.bitselect(v128.load(a), v128.load(b), v128.load(c)));
    dst += 16; a += 16; b += 16; c += 16;
  }
}
