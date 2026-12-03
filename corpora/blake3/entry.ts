import { hashUnsafe } from "./upstream/index_simd";
import { hashSWAR } from "./upstream/index";

export function hash(input: usize, length: usize, output: usize): void {
  if (USE_SWAR) hashSWAR(input, length, output);
  else hashUnsafe(input, length, output);
}
