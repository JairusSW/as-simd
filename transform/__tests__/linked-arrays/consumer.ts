import { create as make, readHigh, storeRecord as put } from "./provider";

// The caller has no vector annotation; its producer and readers cross files.
export function high(n: i32, at: i32): u32 {
  const records = make(n);
  put(records, 1);
  return readHigh(records, at);
}
