// One block contains four interleaved RGBA pixels.
export function opaqueGroups(_dst: usize, ptr: usize, _b: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const opaque = i8x16.eq(v128.load(ptr), i8x16.splat(-1));
    if (isDefined(HAND)) {
      count += u32(!v128.any_true(v128.andnot(i32x4.splat(i32.MIN_VALUE), opaque)));
    } else {
      count += u32((i8x16.bitmask(opaque) & 0x8888) == 0x8888);
    }
    ptr += 16;
  }
  return count;
}

// Eight PCM samples contain four samples from each stereo channel.
export function activeLeft(_dst: usize, ptr: usize, _b: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const active = i16x8.gt_s(v128.load(ptr), i16x8.splat(16384));
    if (isDefined(HAND)) {
      count += u32(v128.any_true(v128.and(active, i32x4.splat(0x00008000))));
    } else {
      count += u32((i16x8.bitmask(active) & 0x55) != 0);
    }
    ptr += 16;
  }
  return count;
}

// Two records contain a status word followed by a signed value.
export function matchingStatus(_dst: usize, ptr: usize, _b: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const value = v128.load(ptr);
    if (isDefined(HAND)) {
      const difference = v128.xor(value, i32x4(i32.MIN_VALUE, 0, 0, 0));
      count += u32(!v128.any_true(v128.and(difference, i64x2.splat(0x0000000080000000))));
    } else {
      count += u32((i32x4.bitmask(value) & 5) == 1);
    }
    ptr += 16;
  }
  return count;
}

// The higher of two 64-bit slots holds signed metadata.
export function cleanMetadata(_dst: usize, ptr: usize, _b: usize, blocks: u32): u32 {
  let count: u32 = 0;
  while (blocks--) {
    const value = v128.load(ptr);
    if (isDefined(HAND)) {
      count += u32(!v128.any_true(v128.and(value, i64x2(0, i64.MIN_VALUE))));
    } else {
      count += u32((i64x2.bitmask(value) & 2) == 0);
    }
    ptr += 16;
  }
  return count;
}
