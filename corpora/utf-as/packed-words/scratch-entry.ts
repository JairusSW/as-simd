import { SCRATCH, validateSimd } from "./assembly/utf/validate";

export function validateUtf8(p: usize, len: i32): bool {
  return validateSimd(p, len);
}

export function scratchPointer(): usize {
  return SCRATCH;
}
