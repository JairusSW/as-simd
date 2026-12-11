import { UTF8 } from "utf-as";

export function byteLength(p: usize, units: i32, terminated: bool): i32 {
  return UTF8.byteLengthUnsafe(p, units, terminated);
}
