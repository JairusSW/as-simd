import { encode } from "./encode";
export function encodeStored(dst: usize, p: usize, unused: usize, blocks: u32): u32 {
  return encode(dst,p,blocks<<4);
}
