// Count RGBA blocks whose four alpha bytes are opaque.
export function opaqueGroups(_dst: usize, ptr: usize, _b: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const opaque = i8x16.eq(v128.load(ptr), i8x16.splat(-1));
    count += u32((i8x16.bitmask(opaque) & 0x8888) == 0x8888);
    ptr += 16;
  }
  return count;
}

// Count stereo blocks with at least one left sample above the threshold.
export function activeLeft(_dst: usize, ptr: usize, _b: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const active = i16x8.gt_s(v128.load(ptr), i16x8.splat(16384));
    count += u32((i16x8.bitmask(active) & 0x55) != 0);
    ptr += 16;
  }
  return count;
}
