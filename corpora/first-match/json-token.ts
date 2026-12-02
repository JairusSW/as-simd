import { scanValueEnd_SIMD } from "../../../json-as/assembly/util/scanValueEndSimd";
export function tokenEnd(p: usize, end: usize): usize {
  return scanValueEnd_SIMD<string>(p, end);
}
