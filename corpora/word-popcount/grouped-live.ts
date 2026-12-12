export { seedScratch, vectorScratch, byteScratch, halfwordScratch, wordScratch } from "../dot/constant-live";
export { bitmapCardinality, bitmapIntersection, hammingDistance } from "./grouped";

export function genericSignedCounts(dst: usize, src: usize): void {
  v128.store(dst, v128.extadd_pairwise<i16>(v128.extadd_pairwise<i8>(v128.popcnt<i8>(v128.load(src)))));
}
