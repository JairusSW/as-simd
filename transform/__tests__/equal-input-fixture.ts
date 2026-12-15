export function liveCursors(dst: usize, left: usize, right: usize, count: u32): u32 {
  while (count--) {
    v128.store(dst, i16x8.eq(v128.load(left), v128.load(right)));
    dst += 16;
    left += 16;
    right += 16;
  }
  return <u32>dst * 59 + <u32>left * 23 + <u32>right * 11 + count;
}

export function liveIndexedBlend(dst: usize, left: usize, right: usize, count: u32): u32 {
  let offset: usize = 13;
  for (let i: u32 = 0; i < count; ++i) {
    v128.store(dst + (offset = usize(i) << 4), i8x16.avgr_u(v128.load(left + offset), v128.load(right + offset)));
  }
  return u32(offset);
}

export function terminalBlend(dst: usize, left: usize, right: usize, count: u32): void {
  while (count--) {
    v128.store(dst, i8x16.avgr_u(v128.load(left), v128.load(right)));
    dst += 16;
    left += 16;
    right += 16;
  }
}

export function postLoopStore(dst: usize, left: usize, right: usize, count: u32): void {
  while (count--) {
    v128.store(dst, i16x8.sub(v128.load(left), v128.load(right)));
    dst += 16;
    left += 16;
    right += 16;
  }
  store<u8>(dst, 0xa7);
}
