import { dtoa_buffered } from "xjb-as";
export { sumCarries } from "./stream";

const text = memory.data(64);

export function formatFloats(ptr: usize, bytes: usize): u32 {
  let sum: u32 = 0;
  while (bytes >= 8) {
    const length = dtoa_buffered(text, load<f64>(ptr));
    sum += length * 257 + load<u16>(text) + load<u16>(text + 2 * (length - 1));
    ptr += 8;
    bytes -= 8;
  }
  return sum;
}
