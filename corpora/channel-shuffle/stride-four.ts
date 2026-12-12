export { splitRedGreen } from "./index";

export function splitBlueAlpha(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const first = v128.load(a), second = v128.load(b);
    v128.store(dst, v128.shuffle<u8>(first, second, 2,6,10,14,18,22,26,30,3,7,11,15,19,23,27,31));
    dst += 16; a += 16; b += 16;
  }
}
