export function lumaGate(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, blocks & 1 ? i8x16.gt_u(v128.load(a), v128.load(b))
      : i8x16.lt_u(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function pcmGate(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, blocks & 1 ? i16x8.min_s(v128.load(a), v128.load(b))
      : i16x8.max_s(v128.load(a), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export { lumaLocal, pcmLocal } from "./conditional-locals";
