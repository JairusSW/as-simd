import { i64x2_swar } from "../../assembly/v128/lanes";
import { seedScratch as seedExisting } from "../dot/constant-live";
export { vectorScratch, byteScratch, halfwordScratch, wordScratch } from "../dot/constant-live";
export { bitmapCardinality, bitmapIntersection, hammingDistance } from "./simd";

export function seedScratch(): void {
  seedExisting();
  i64x2_swar(0, 0x5678);
}

export function longScratch(): u64 { return i64x2_swar.take_hi(); }
