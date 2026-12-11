import { check_block_subdivided } from "./assembly/utf/validate";

export function checkMasks(ptr: usize): void {
  const b0 = v128.load(ptr, 0);
  const b1 = v128.load(ptr, 16);
  const b2 = v128.load(ptr, 32);
  const b3 = v128.load(ptr, 48);
  const previous = v128.load(ptr, 64);
  const carry = v128.load(ptr, 80);
  const error = v128.load(ptr, 96);
  v128.store(ptr, check_block_subdivided(b0, b1, b2, b3, previous, carry, error), 112);
}
