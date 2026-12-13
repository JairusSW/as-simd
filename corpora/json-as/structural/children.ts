import { JSON } from "../upstream/assembly/index";

@inline
function scanRequests(input: usize, bytes: u32, check: bool): usize {
  const count = load<u32>(input);
  const starts = input + 8;
  const ends = starts + usize(count) * 4;
  const text = ends + usize(count) * 4;
  const bound = input + bytes;
  let total: usize = 0;
  for (let i: usize = 0; i < count; ++i) {
    const start = text + load<u32>(starts + i * 4);
    const end = JSON.Util.scanValueEnd(start, bound);
    if (check && end != text + load<u32>(ends + i * 4)) unreachable();
    total += end - start;
  }
  return input + total;
}

export function scanChildren(input: usize, bytes: u32): usize {
  return scanRequests(input, bytes, false);
}

export function checkChildren(input: usize, bytes: u32): usize {
  return scanRequests(input, bytes, true);
}
