import { utf8_to_utf16le, utf16le_to_utf8 } from "utf-as/assembly/utf/utf8";

export function decodeBatch(src: usize, bytes: i32, dst: usize, count: u32): u32 {
  let units: u32 = 0;
  for (let i: u32 = 0; i < count; ++i) units += u32(utf8_to_utf16le(src, bytes, dst));
  return units;
}

export function encodeBatch(src: usize, units: i32, dst: usize, count: u32): u32 {
  let bytes: u32 = 0;
  for (let i: u32 = 0; i < count; ++i) bytes += u32(utf16le_to_utf8(src, units, dst));
  return bytes;
}
