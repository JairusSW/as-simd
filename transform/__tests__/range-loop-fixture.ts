export function gain(dst: usize, src: usize, start: i32, end: i32): i32 {
  let i = start;
  for (; i < end; i += 16) {
    const offset = i & 255;
    v128.store(dst + offset, f32x4.mul(v128.load(src + offset), f32x4.splat(2)));
  }
  return i;
}

export function addInclusive(dst: usize, start: u32, end: u32): u32 {
  let i = start;
  for (; i <= end; i += 3) {
    const offset = i & 255;
    v128.store(dst + offset, i8x16.add(v128.load(dst + offset), i8x16.splat(1)));
  }
  return i;
}

// Each operation uses the induction variable, including the lane-memory
// addresses, replacement value and shift count.
export function updateLanes(dst: usize, src: usize, start: i32, end: i32): i32 {
  let i = start;
  for (; i < end; i += 16) {
    const offset = i & 255;
    const x = v128.load8x8_u(src + offset);
    const y = v128.load16_lane(src + offset + 2, x, 3);
    const z = i16x8.replace_lane(y, 6, <i16>i);
    const bits = v128.bitselect(x, z, i16x8.splat(0xff));
    const shifted = i16x8.shl(bits, i & 7);
    store<i16>(dst + offset, i16x8.extract_lane_s(shifted, 6));
    v128.store16_lane(dst + offset + 2, shifted, 3);
  }
  return i;
}

export function copyStreams(dst: usize, src: usize, offset: usize, blocks: u32): usize {
  while (blocks--) {
    v128.store(dst + offset, v128.load(src + offset, 1));
    offset += 16;
  }
  return offset;
}

// The source changes conditionally; only the destination has an invariant base.
export function movingBase(dst: usize, src: usize, offset: usize, blocks: u32): usize {
  while (blocks--) {
    v128.store(dst + offset, v128.load(src + offset));
    src ^= offset & 16;
    offset += 16;
  }
  return offset;
}

// The guard performs wrapping addition before the signed comparison.
export function windowEnd(dst:usize, src:usize, start:i32, end:i32):i32 {
  let i=start;
  while (i+16 <= end) {
    const offset=i & 255;
    v128.store(dst+offset, i8x16.add(v128.load(src+offset), i8x16.splat(1)));
    i+=16;
  }
  return i;
}

export function unsignedWindowEnd(dst:usize, src:usize, start:u32, end:u32):u32 {
  let i=start;
  while (i+16 < end) {
    const offset=i & 255;
    v128.store(dst+offset, i8x16.add(v128.load(src+offset), i8x16.splat(1)));
    i+=16;
  }
  return i;
}
