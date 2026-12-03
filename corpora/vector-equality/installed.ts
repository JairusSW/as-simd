import { UTF8 } from "utf-as/assembly/utf/utf8";

export function encode(src: usize, len: i32, dst: usize): usize {
  return UTF8.encodeUnsafe(src, len, dst);
}
