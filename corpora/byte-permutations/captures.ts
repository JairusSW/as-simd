import { v128_swar as scratch } from "../../assembly/v128/fallback";
import { i8x16_swar as lanes } from "../../assembly/v128/lanes";

let saved: v128 = v128.splat<u8>(0);

export function swap32(dst: usize, src: usize): void {
  const value = v128.load(src);
  v128.store(dst, i8x16.shuffle(value, value, 3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12));
}

export function twoInputs(dst: usize, left: usize, right: usize): void {
  const a = v128.load(left);
  const b = v128.load(right);
  v128.store(dst, v128.shuffle<u8>(a, b, 31, 30, 29, 28, 27, 26, 25, 24, 7, 6, 5, 4, 19, 18, 17, 16));
}

export function writeBetween(dst: usize, src: usize): void {
  const value = v128.load(src);
  store<u8>(src, 255);
  v128.store(dst, i8x16.shuffle(value, value, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0));
}

export function escape(dst: usize, src: usize): void {
  const value = v128.load(src);
  saved = value;
  v128.store(dst, i8x16.shuffle(value, value, 3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12));
}

export function recall(dst: usize): void {
  v128.store(dst, saved);
}

export function lastHigh(): u64 {
  return scratch.take_hi();
}

export function lastLaneHigh(): u64 {
  return lanes.take_hi();
}
