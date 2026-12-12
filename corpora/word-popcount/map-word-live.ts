export { seedScratch, vectorScratch, byteScratch, halfwordScratch, wordScratch } from "../dot/constant-live";
export { intersectionCount, unionCount, xorCount } from "./map";
export { xorLowNibbleCount } from "./map-masked";

export function intersectionThenUnionCount(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.and(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.or(v128.load(dst + offset), v128.load(a + offset)));
  }
  let sum: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i) {
    const value = v128.load(dst + (usize(i) << 4));
    sum += u32(popcnt(i64x2.extract_lane(value, 0)) + popcnt(i64x2.extract_lane(value, 1)));
  }
  return sum;
}
