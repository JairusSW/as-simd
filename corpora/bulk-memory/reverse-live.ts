import { v128_swar } from "../../assembly/v128/fallback";
import { i8x16_swar, remember_i8x16_high } from "../../assembly/v128/lanes";
export { copyBack, copyBackCount, copyBackEnds, fillBack } from "./reverse";

export function seed(): void {
  v128_swar(0, 0x1122334455667788);
  remember_i8x16_high(0x554433221100abcd);
}

export function high(): u64 {
  return v128_swar.take_hi();
}

export function byteHigh(): u64 {
  return i8x16_swar.take_hi();
}
