import { V128Fallback } from "./value";
import { v128_swar } from "./fallback";
export { i8x16_swar, i16x8_swar, i32x4_swar, i64x2_swar } from "./lanes";
export { remember_i32x4_high } from "./lanes";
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

/** Rewrite-owned slots have no escaping readers. Read both halves before
 * updating the slot so a trapping load cannot partially replace its value. */
@inline export function reload(
  slot: V128Fallback | null,
  ptr: usize,
  offset: usize = 0,
  align: usize = 1,
): V128Fallback {
  const lo = v128_swar.load(ptr, offset, align);
  const hi = v128_swar.take_hi();
  // Keep this allocation check local. Passing a nullable slot to another
  // helper adds a GC root write at each load, even when that helper is inlined.
  if (slot === null) return new V128Fallback(lo, hi);
  store<u64>(changetype<usize>(slot), lo, offsetof<V128Fallback>("lo"));
  store<u64>(changetype<usize>(slot), hi, offsetof<V128Fallback>("hi"));
  return slot;
}

/** The transform only supplies a private slot, after computing both words. */
@inline export function reuseResult(slot: V128Fallback | null, lo: u64, hi: u64): V128Fallback {
  if (slot === null) return new V128Fallback(lo, hi);
  store<u64>(changetype<usize>(slot), lo, offsetof<V128Fallback>("lo"));
  store<u64>(changetype<usize>(slot), hi, offsetof<V128Fallback>("hi"));
  return slot;
}
