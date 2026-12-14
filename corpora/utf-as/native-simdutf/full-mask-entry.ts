import { UTF8 } from "utf-as/assembly/utf/utf8";

export function encodeBatch(src: usize, units: i32, dst: usize, count: u32): u32 {
  let bytes: u32 = 0;
  for (let i: u32 = 0; i < count; ++i) bytes += u32(UTF8.encodeUnsafe(src, units, dst));
  return bytes;
}
