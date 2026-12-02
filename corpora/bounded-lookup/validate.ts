import { validateSimd } from "../../../utf-as/assembly/utf/validate";

export function validateUtf8(ptr: usize, blocks: u32): bool {
  return validateSimd(ptr, blocks << 4);
}
