// Count negative PCM32 samples or float samples above a clipping threshold.
@inline function signs(value: v128, clip: bool): v128 {
  return clip ? f32x4.gt(value, f32x4.splat(0.95)) : value;
}

@inline function count(value: v128): u32 {
  return popcnt(i32x4.bitmask(value));
}

@inline function scan(ptr: usize, blocks: u32, clip: bool): u32 {
  let total: u32 = 0;
  if (HAND) {
    let a = i32x4.splat(0), b = a, c = a, d = a;
    while (blocks >= 4) {
      a = i32x4.add(a, i32x4.shr_u(signs(v128.load(ptr), clip), 31));
      b = i32x4.add(b, i32x4.shr_u(signs(v128.load(ptr, 16), clip), 31));
      c = i32x4.add(c, i32x4.shr_u(signs(v128.load(ptr, 32), clip), 31));
      d = i32x4.add(d, i32x4.shr_u(signs(v128.load(ptr, 48), clip), 31));
      ptr += 64;
      blocks -= 4;
    }
    const sum = i32x4.add(i32x4.add(a, b), i32x4.add(c, d));
    total = u32(i32x4.extract_lane(sum, 0) + i32x4.extract_lane(sum, 1) +
      i32x4.extract_lane(sum, 2) + i32x4.extract_lane(sum, 3));
  } else {
    while (blocks >= 4) {
      total += (count(signs(v128.load(ptr), clip)) + count(signs(v128.load(ptr, 16), clip))) +
        (count(signs(v128.load(ptr, 32), clip)) + count(signs(v128.load(ptr, 48), clip)));
      ptr += 64;
      blocks -= 4;
    }
  }
  while (blocks--) {
    total += count(signs(v128.load(ptr), clip));
    ptr += 16;
  }
  return total;
}

export function negativePcm32(ptr: usize, blocks: u32): u32 {
  return scan(ptr, blocks, false);
}

export function clippedFloat32(ptr: usize, blocks: u32): u32 {
  return scan(ptr, blocks, true);
}
