import { encrypt } from "./present";

// The caller supplies a 10-byte little-endian master key followed by 256
// writable bytes for the expanded keys. Each call includes key expansion.
export function encrypt80(dst: usize, src: usize, key: usize, pairs: u32): void {
  let lo = load<u16>(key);
  let hi = load<u64>(key, 2);
  const schedule = key + 10;
  store<u64>(schedule, hi);
  for (let round: u32 = 1; round <= 31; round++) {
    const nextLo = u16(hi >> 3);
    hi = (hi >> 19) | (u64(lo) << 45) | (hi << 61);
    const sub = (0x21748fe3da09b65c as u64) >> ((hi >> 60) << 2);
    hi = (hi & 0x0fffffffffffffff) | (sub << 60);
    hi ^= round >> 1;
    lo = nextLo ^ u16(round << 15);
    store<u64>(schedule + (round << 3), hi);
  }
  encrypt(dst, src, schedule, pairs);
}
