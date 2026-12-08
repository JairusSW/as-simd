import { UTF8 } from "./assembly/utf/utf8";

export function validateUtf8(p: usize, len: i32): bool {
  return UTF8.validateUnsafe(p, len);
}
