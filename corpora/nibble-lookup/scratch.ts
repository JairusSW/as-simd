import { i8x16_swar } from "../../assembly/v128/lanes";

export function lookup(dst: usize, src: usize): void {
  v128.store(dst, i8x16.swizzle(
    i8x16(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15), v128.load(src),
  ));
}

export function scratch(): u64 {
  return i8x16_swar.take_hi();
}

const buffer = memory.data(32);
export function space(): usize { return buffer; }

export function narrowIndices(dst: usize, src: usize): void {
  v128.store(dst, i8x16.swizzle(
    i8x16(1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 2, 2, 3, 4),
    i8x16.shr_u(v128.load(src), 13),
  ));
}
