import { lanes } from "./records";
import { lanes as explicit } from "./records/index";
import { read as fromFile } from "./same-name";
import { read as fromIndex } from "./same-name/index";

export function readDirectory(lo: i64, hi: i64): i64 {
  const a = lanes(lo,hi);
  const b = explicit(hi,lo);
  const p = changetype<usize>(a), q = changetype<usize>(b);
  return load<i64>(p,8) + load<i64>(q,16);
}


export function readBoth(lo: i64, hi: i64): i64 {
  return fromFile(lo) + fromIndex(lanes(lo,hi));
}
