import { pair } from "./record-entry";

export function raw(lo: i64, hi: i64): i64 {
  const records = pair(lo, hi);
  const address = changetype<usize>(records);
  return load<i64>(address, 8) + load<i64>(address, 24);
}
