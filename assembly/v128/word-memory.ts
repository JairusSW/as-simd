import { v128_swar } from "./fallback";
export { v128_swar as lane } from "./fallback";

@inline export function low(ptr: usize): u64 {
  return load<u64>(ptr);
}

@inline export function high(ptr: usize): u64 {
  return load<u64>(ptr, 8);
}

@inline export function remember(hi: u64): void {
  v128_swar(0, hi);
}

@inline export function write(ptr: usize, lo: u64, hi: u64): void {
  v128_swar.store(ptr, lo, hi);
}

export { V128Fallback as Vector } from "./value";
