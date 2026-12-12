export { seedScratch, vectorScratch, byteScratch, halfwordScratch, wordScratch } from "../dot/constant-live";
export { bitmapCardinality, bitmapIntersection, hammingDistance } from "./grouped";

export function genericSignedCounts(dst: usize, src: usize): void {
  v128.store(dst, v128.extadd_pairwise<i16>(v128.extadd_pairwise<i8>(v128.popcnt<i8>(v128.load(src)))));
}

export function namedCounts(dst: usize, src: usize): void {
  const bytes = i8x16.popcnt(v128.load(src));
  const pairs: v128 = i16x8.extadd_pairwise_i8x16_s(bytes);
  const words = i32x4.extadd_pairwise_i16x8_u(pairs);
  v128.store(dst, words);
}
