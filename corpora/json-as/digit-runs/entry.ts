import { scanDigits } from "../upstream/assembly/util/scanDigits";
import { skipCheckedValue, skipCursorWhitespace } from "../upstream/assembly/deserialize/cursor";

export function scan(ptr: usize, bytes: usize): usize {
  const end = ptr + bytes;
  const next = skipCheckedValue(ptr, end);
  return next != 0 && skipCursorWhitespace(next, end) == end ? end : 0;
}

export function digits(ptr: usize, end: usize): usize {
  return scanDigits(ptr, end);
}
