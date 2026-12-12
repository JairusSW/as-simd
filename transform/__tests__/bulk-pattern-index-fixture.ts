export function fillRange(dst: usize, first: u32, end: u32): u32 {
  const record = i32x4.splat(0x190475ab);
  let i: u32 = first;
  for (; i < end; ++i) v128.store(dst + (usize(i) << 4), record);
  return i;
}
