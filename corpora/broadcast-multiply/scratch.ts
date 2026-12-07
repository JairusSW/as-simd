import { v128_swar } from "../../assembly/v128/fallback";
import { i16x8_swar, remember_i16x8_high } from "../../assembly/v128/lanes";

export function prime(): void {
  v128_swar(0, 0x12345678);
  remember_i16x8_high(0x87654321);
}
export function vectorHigh(): u64 {
  return v128_swar.take_hi();
}
export function laneHigh(): u64 {
  return i16x8_swar.take_hi();
}
export function residual(dst: usize, a: usize, b: usize, gain: i16): void {
  v128.store(dst, i16x8.sub(v128.load(a), i16x8.mul(i16x8.splat(gain), v128.load(b))));
}
