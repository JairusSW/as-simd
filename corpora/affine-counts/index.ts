import { escapes, whitespace } from "./predicates";

export { bmpByteLength } from "../utf-length/plain";

export function jsonEscapeCount(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  const end = p + (<usize>blocks << 4);
  while (p + 32 <= end) {
    count += popcnt(i16x8.bitmask(escapes(v128.load(p)))) +
      popcnt(i16x8.bitmask(escapes(v128.load(p, 16))));
    p += 32;
  }
  if (p + 16 <= end) count += popcnt(i16x8.bitmask(escapes(v128.load(p))));
  return count;
}

export function jsonSpaceCount(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  const end = p + (<usize>blocks << 4);
  while (p + 32 <= end) {
    count += popcnt(i16x8.bitmask(whitespace(v128.load(p)))) +
      popcnt(i16x8.bitmask(whitespace(v128.load(p, 16))));
    p += 32;
  }
  if (p + 16 <= end) count += popcnt(i16x8.bitmask(whitespace(v128.load(p))));
  return count;
}

export function nonAsciiUtf16(p: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    count += popcnt(i16x8.bitmask(i16x8.ge_u(v128.load(p), i16x8.splat(128))));
    p += 16;
  }
  return count;
}
