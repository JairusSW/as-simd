export function luma(p: usize, n: u32): i32 {
  let sum: i32 = 0;
  let lanes = i32x4.splat(0);
  while (n--) {
    const v = v128.load(p);
    if (HAND) lanes = i32x4.add(lanes, i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(v)));
    else sum += i32(i8x16.extract_lane_u(v,0)) + i32(i8x16.extract_lane_u(v,1)) + i32(i8x16.extract_lane_u(v,2)) + i32(i8x16.extract_lane_u(v,3)) +
      i32(i8x16.extract_lane_u(v,4)) + i32(i8x16.extract_lane_u(v,5)) + i32(i8x16.extract_lane_u(v,6)) + i32(i8x16.extract_lane_u(v,7)) +
      i32(i8x16.extract_lane_u(v,8)) + i32(i8x16.extract_lane_u(v,9)) + i32(i8x16.extract_lane_u(v,10)) + i32(i8x16.extract_lane_u(v,11)) +
      i32(i8x16.extract_lane_u(v,12)) + i32(i8x16.extract_lane_u(v,13)) + i32(i8x16.extract_lane_u(v,14)) + i32(i8x16.extract_lane_u(v,15));
    p += 16;
  }
  return HAND ? i32x4.extract_lane(lanes, 0) + i32x4.extract_lane(lanes, 1) + i32x4.extract_lane(lanes, 2) + i32x4.extract_lane(lanes, 3) : sum;
}

export function quantized(p: usize, n: u32): i32 {
  let sum: i32 = 0;
  let lanes = i32x4.splat(0);
  while (n--) {
    const v = v128.load(p);
    if (HAND) lanes = i32x4.add(lanes, i32x4.extadd_pairwise_i16x8_s(i16x8.extadd_pairwise_i8x16_s(v)));
    else sum += i32(i8x16.extract_lane_s(v,0)) + i32(i8x16.extract_lane_s(v,1)) + i32(i8x16.extract_lane_s(v,2)) + i32(i8x16.extract_lane_s(v,3)) +
      i32(i8x16.extract_lane_s(v,4)) + i32(i8x16.extract_lane_s(v,5)) + i32(i8x16.extract_lane_s(v,6)) + i32(i8x16.extract_lane_s(v,7)) +
      i32(i8x16.extract_lane_s(v,8)) + i32(i8x16.extract_lane_s(v,9)) + i32(i8x16.extract_lane_s(v,10)) + i32(i8x16.extract_lane_s(v,11)) +
      i32(i8x16.extract_lane_s(v,12)) + i32(i8x16.extract_lane_s(v,13)) + i32(i8x16.extract_lane_s(v,14)) + i32(i8x16.extract_lane_s(v,15));
    p += 16;
  }
  return HAND ? i32x4.extract_lane(lanes, 0) + i32x4.extract_lane(lanes, 1) + i32x4.extract_lane(lanes, 2) + i32x4.extract_lane(lanes, 3) : sum;
}

export function depth(p: usize, n: u32): i32 {
  let sum: i32 = 0;
  let lanes = i32x4.splat(0);
  while (n--) {
    const v = v128.load(p);
    if (HAND) lanes = i32x4.add(lanes, i32x4.extadd_pairwise_i16x8_u(v));
    else sum += i32(i16x8.extract_lane_u(v,0)) + i32(i16x8.extract_lane_u(v,1)) + i32(i16x8.extract_lane_u(v,2)) + i32(i16x8.extract_lane_u(v,3)) +
      i32(i16x8.extract_lane_u(v,4)) + i32(i16x8.extract_lane_u(v,5)) + i32(i16x8.extract_lane_u(v,6)) + i32(i16x8.extract_lane_u(v,7));
    p += 16;
  }
  return HAND ? i32x4.extract_lane(lanes, 0) + i32x4.extract_lane(lanes, 1) + i32x4.extract_lane(lanes, 2) + i32x4.extract_lane(lanes, 3) : sum;
}

export function pcm(p: usize, n: u32): i32 {
  let sum: i32 = 0;
  let lanes = i32x4.splat(0);
  while (n--) {
    const v = v128.load(p);
    if (HAND) lanes = i32x4.add(lanes, i32x4.extadd_pairwise_i16x8_s(v));
    else sum += i32(i16x8.extract_lane_s(v,0)) + i32(i16x8.extract_lane_s(v,1)) + i32(i16x8.extract_lane_s(v,2)) + i32(i16x8.extract_lane_s(v,3)) +
      i32(i16x8.extract_lane_s(v,4)) + i32(i16x8.extract_lane_s(v,5)) + i32(i16x8.extract_lane_s(v,6)) + i32(i16x8.extract_lane_s(v,7));
    p += 16;
  }
  return HAND ? i32x4.extract_lane(lanes, 0) + i32x4.extract_lane(lanes, 1) + i32x4.extract_lane(lanes, 2) + i32x4.extract_lane(lanes, 3) : sum;
}

export function timestampDeltas(p: usize, n: u32): i64 {
  let sum: i64 = 0;
  let lanes = i32x4.splat(0);
  while (n--) {
    const v = v128.load(p);
    if (HAND) lanes = i64x2.add(lanes, v);
    else sum += i64(i64x2.extract_lane(v,0)) + i64(i64x2.extract_lane(v,1));
    p += 16;
  }
  return HAND ? i64x2.extract_lane(lanes, 0) + i64x2.extract_lane(lanes, 1) : sum;
}
