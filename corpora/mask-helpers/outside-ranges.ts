@inline function clipped(x: v128): bool {
  if (HAND_RANGE) return i16x8.all_true(i16x8.gt_u(i16x8.add(x, i16x8.splat(512)), i16x8.splat(1023)));
  return i16x8.all_true(v128.or(i16x8.lt_s(x, i16x8.splat(-512)), i16x8.gt_s(x, i16x8.splat(511))));
}

@inline function rejectedSensorMask(x: v128): i32 {
  if (HAND_RANGE) return i16x8.bitmask(i16x8.gt_u(i16x8.sub(x, i16x8.splat(30001)), i16x8.splat(4999)));
  return i16x8.bitmask(v128.or(i16x8.le_u(x, i16x8.splat(30000)), i16x8.ge_u(x, i16x8.splat(-30535))));
}

@inline function rejectedDepth(x: v128): bool {
  if (HAND_RANGE) return i32x4.all_true(i32x4.gt_u(i32x4.add(x, i32x4.splat(70001)), i32x4.splat(90123)));
  return i32x4.all_true(v128.or(i32x4.le_s(x, i32x4.splat(-70002)), i32x4.gt_s(x, i32x4.splat(20122))));
}

// Count audio blocks in which every lane clips outside the allowed peak range.
export function clippedSampleBlocks(src: usize, blocks: u32): u32 {
  let count: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i, src += 16) count += u32(clipped(v128.load(src)));
  return count;
}

// Count individual unsigned sensor samples outside the calibrated window.
export function rejectedSensorSamples(src: usize, blocks: u32): u32 {
  let count: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i, src += 16) count += popcnt<u32>(rejectedSensorMask(v128.load(src)));
  return count;
}

// Count depth blocks that contain no values within the clipping planes.
export function rejectedDepthBlocks(src: usize, blocks: u32): u32 {
  let count: u32 = 0;
  for (let i: u32 = 0; i < blocks; ++i, src += 16) count += u32(rejectedDepth(v128.load(src)));
  return count;
}
