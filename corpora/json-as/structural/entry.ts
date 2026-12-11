import { JSON } from "../upstream/assembly/index";

export function scan(p: usize, bytes: u32): usize {
  return JSON.Util.scanValueEnd(p, p + bytes);
}
