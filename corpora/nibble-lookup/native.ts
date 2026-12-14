export { hexDigits, utf8Widths, nibblePopcounts, paletteIndices } from "./index";

// Per-byte Hamming distance between two byte streams.
export function byteDistance(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    if (isDefined(AS_SIMD_HAND_POPCOUNT)) {
      v128.store(dst, i8x16.popcnt(v128.xor(v128.load(a), v128.load(b))));
    } else {
      const delta = v128.xor(v128.load(a), v128.load(b));
      const table = i8x16(0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4);
      const low = i8x16.swizzle(table, v128.and(delta, i8x16.splat(15)));
      const high = i8x16.swizzle(table, v128.and(i16x8.shr_u(delta, 4), i8x16.splat(15)));
      v128.store(dst, i8x16.add(low, high));
    }
    dst += 16;
    a += 16;
    b += 16;
  }
}
