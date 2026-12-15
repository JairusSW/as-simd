export { raidParity, maskedDelta, bitmapClear } from "../stream-cursors/ternary";
export { composite, maskedChange } from "./mask-alias";
export { unmaskedChanges, compositeChanges } from "./mask-alias-wide";

export function unmaskedLive(dst: usize, a: usize, b: usize, maskA: usize, maskB: usize, blocks: u32): u32 {
  while (blocks--) {
    v128.store(dst, v128.andnot(
      v128.xor(v128.load(a), v128.load(b)),
      v128.xor(v128.load(maskA), v128.load(maskB)),
    ));
    dst += 16;
    a += 16;
    b += 16;
    maskA += 16;
    maskB += 16;
  }
  return u32(dst ^ (a << 1) ^ (b << 2) ^ (maskA << 3) ^ (maskB << 4) ^ blocks);
}

export function restoreParity(dst: usize, a: usize, b: usize, c: usize, blocks: u32): u32 {
  while (blocks--) {
    v128.store(dst, v128.xor(v128.load(a), v128.xor(v128.load(b), v128.load(c))));
    dst += 16;
    a += 16;
    b += 16;
    c += 16;
  }
  return <u32>(dst ^ (a << 1) ^ (b << 2) ^ (c << 3) ^ blocks);
}

export function mergeMask(dst: usize, a: usize, b: usize, c: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.or(v128.andnot(v128.load(a), v128.load(b)), v128.load(c)));
    dst += 16;
    a += 16;
    b += 16;
    c += 16;
  }
}

export function matchOrMask(dst: usize, a: usize, b: usize, c: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, v128.or(v128.load(c), v128.xor(v128.load(a), v128.load(b))));
    dst += 16;
    a += 16;
    b += 16;
    c += 16;
  }
}
