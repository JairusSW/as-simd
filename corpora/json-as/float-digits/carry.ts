import { dtoa_buffered } from "xjb-as";

export function format(dst: usize, value: f64): u32 {
  return dtoa_buffered(dst, value);
}
