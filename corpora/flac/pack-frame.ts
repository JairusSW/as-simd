import { encode } from "./encode";

export function encodePackedFrame(dst: usize, input: usize, unused: usize, blocks: u32): u32 {
  return encode(input, blocks << 3, dst);
}
