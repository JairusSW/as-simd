export { lumaBlend, pcmResidual } from "../applications/buffers";

export function pcmMix(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const left = v128.load(a);
    const right = v128.load(b);
    const mixed = i16x8.add_sat_s(left, right);
    v128.store(dst, mixed);
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function bitmapDifference(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const left = v128.load(a);
    const right = v128.load(b);
    v128.store(dst, v128.andnot(left, right));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function raidParity(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const update = v128.xor(v128.load(a), v128.load(b));
    const previous = v128.load(dst);
    v128.store(dst, v128.xor(update, previous));
    dst += 16;
    a += 16;
    b += 16;
  }
}
