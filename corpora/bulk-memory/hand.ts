// The benchmark supplies complete, disjoint spans for all timed calls.
export function copy(dst: usize, src: usize, blocks: u32): usize {
  memory.copy(dst, src, blocks << 4);
  return dst + (blocks << 4);
}
export function clear(dst: usize, blocks: u32): usize {
  memory.fill(dst, 0, blocks << 4);
  return dst + (blocks << 4);
}
export function fill(dst: usize, value: u8, blocks: u32): usize {
  memory.fill(dst, value, blocks << 4);
  return dst + (blocks << 4);
}
