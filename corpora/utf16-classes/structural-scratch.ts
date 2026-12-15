import { v128_swar } from "../../assembly/v128/fallback";
import { i16x8_swar } from "../../assembly/v128/lanes";

export { structural, nonClosing } from "./structural-words";

export function laneHigh(): u64 {
  return i16x8_swar.take_hi();
}

export function vectorHigh(): u64 {
  return v128_swar.take_hi();
}
