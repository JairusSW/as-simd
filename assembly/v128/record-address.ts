import { OBJECT, TOTAL_OVERHEAD } from "rt/common";

@inline export function lengthAt(ptr: usize): i32 {
  return changetype<OBJECT>(ptr - TOTAL_OVERHEAD).rtSize >>> 4;
}

@inline export function checkedAddress(ptr: usize, index: i32): usize {
  if (u32(index) >= u32(lengthAt(ptr))) throw new RangeError("Index out of range");
  return ptr + (usize(index) << 4);
}
