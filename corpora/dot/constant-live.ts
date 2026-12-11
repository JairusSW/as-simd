import { v128_swar } from "../../assembly/v128/fallback";
import {
  i8x16_swar, i16x8_swar, i32x4_swar, remember_i8x16_high, remember_i16x8_high, remember_i32x4_high,
} from "../../assembly/v128/lanes";

export { stereoPairs, unsignedPairs, accumulateFourTaps } from "./constant";

export function seedScratch(): void {
  v128_swar(0, 0x1234);
  remember_i8x16_high(0x2345);
  remember_i16x8_high(0x3456);
  remember_i32x4_high(0x4567);
}

export function vectorScratch(): u64 { return v128_swar.take_hi(); }
export function byteScratch(): u64 { return i8x16_swar.take_hi(); }
export function halfwordScratch(): u64 { return i16x8_swar.take_hi(); }
export function wordScratch(): u64 { return i32x4_swar.take_hi(); }
