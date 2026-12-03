import * as records from "./records";
import * as api from "./record-entry";

export function raw(lo: i64, hi: i64): i64 {
  const a = records.lanes(lo, hi);
  const b = api.pair(hi, lo);
  return load<i64>(changetype<usize>(a), 8) + load<i64>(changetype<usize>(b), 8);
}
