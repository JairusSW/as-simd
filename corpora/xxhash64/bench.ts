import { hashBytes } from "./hash";

export function xxh64(src: usize, blocks: u32): u64 {
  return hashBytes(src, blocks << 4, 0);
}
