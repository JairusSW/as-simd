@inline function packetParityLanes(v: v128): i32 {
  return i32(i8x16.extract_lane_u(v, 0)) ^
    i32(i8x16.extract_lane_u(v, 1)) ^
    i32(i8x16.extract_lane_u(v, 2)) ^
    i32(i8x16.extract_lane_u(v, 3)) ^
    i32(i8x16.extract_lane_u(v, 4)) ^
    i32(i8x16.extract_lane_u(v, 5)) ^
    i32(i8x16.extract_lane_u(v, 6)) ^
    i32(i8x16.extract_lane_u(v, 7)) ^
    i32(i8x16.extract_lane_u(v, 8)) ^
    i32(i8x16.extract_lane_u(v, 9)) ^
    i32(i8x16.extract_lane_u(v, 10)) ^
    i32(i8x16.extract_lane_u(v, 11)) ^
    i32(i8x16.extract_lane_u(v, 12)) ^
    i32(i8x16.extract_lane_u(v, 13)) ^
    i32(i8x16.extract_lane_u(v, 14)) ^
    i32(i8x16.extract_lane_u(v, 15));
}

export function packetParity(p: usize, n: u32): i32 {
  let result: i32 = 0x12345678;
  let lanes = i32x4.splat(0);
  while (n--) {
    const v = v128.load(p);
    if (HAND) lanes = v128.xor(lanes, v);
    else result ^= packetParityLanes(v);
    p += 16;
  }
  return HAND ? result ^ packetParityLanes(lanes) : result;
}

@inline function statusUnionLanes(v: v128): i32 {
  return i32(i16x8.extract_lane_u(v, 0)) |
    i32(i16x8.extract_lane_u(v, 1)) |
    i32(i16x8.extract_lane_u(v, 2)) |
    i32(i16x8.extract_lane_u(v, 3)) |
    i32(i16x8.extract_lane_u(v, 4)) |
    i32(i16x8.extract_lane_u(v, 5)) |
    i32(i16x8.extract_lane_u(v, 6)) |
    i32(i16x8.extract_lane_u(v, 7));
}

export function statusUnion(p: usize, n: u32): i32 {
  let result: i32 = 0x40000000;
  let lanes = i32x4.splat(0);
  while (n--) {
    const v = v128.load(p);
    if (HAND) lanes = v128.or(lanes, v);
    else result |= statusUnionLanes(v);
    p += 16;
  }
  return HAND ? result | statusUnionLanes(lanes) : result;
}

@inline function signedIntersectionLanes(v: v128): i32 {
  return i32(i8x16.extract_lane_s(v, 0)) &
    i32(i8x16.extract_lane_s(v, 1)) &
    i32(i8x16.extract_lane_s(v, 2)) &
    i32(i8x16.extract_lane_s(v, 3)) &
    i32(i8x16.extract_lane_s(v, 4)) &
    i32(i8x16.extract_lane_s(v, 5)) &
    i32(i8x16.extract_lane_s(v, 6)) &
    i32(i8x16.extract_lane_s(v, 7)) &
    i32(i8x16.extract_lane_s(v, 8)) &
    i32(i8x16.extract_lane_s(v, 9)) &
    i32(i8x16.extract_lane_s(v, 10)) &
    i32(i8x16.extract_lane_s(v, 11)) &
    i32(i8x16.extract_lane_s(v, 12)) &
    i32(i8x16.extract_lane_s(v, 13)) &
    i32(i8x16.extract_lane_s(v, 14)) &
    i32(i8x16.extract_lane_s(v, 15));
}

export function signedIntersection(p: usize, n: u32): i32 {
  let result: i32 = -1;
  let lanes = i32x4.splat(-1);
  while (n--) {
    const v = v128.load(p);
    if (HAND) lanes = v128.and(lanes, v);
    else result &= signedIntersectionLanes(v);
    p += 16;
  }
  return HAND ? result & signedIntersectionLanes(lanes) : result;
}

@inline function signedParityLanes(v: v128): i32 {
  return i32(i16x8.extract_lane_s(v, 0)) ^
    i32(i16x8.extract_lane_s(v, 1)) ^
    i32(i16x8.extract_lane_s(v, 2)) ^
    i32(i16x8.extract_lane_s(v, 3)) ^
    i32(i16x8.extract_lane_s(v, 4)) ^
    i32(i16x8.extract_lane_s(v, 5)) ^
    i32(i16x8.extract_lane_s(v, 6)) ^
    i32(i16x8.extract_lane_s(v, 7));
}

export function signedParity(p: usize, n: u32): i32 {
  let result: i32 = 0x12345678;
  let lanes = i32x4.splat(0);
  while (n--) {
    const v = v128.load(p);
    if (HAND) lanes = v128.xor(lanes, v);
    else result ^= signedParityLanes(v);
    p += 16;
  }
  return HAND ? result ^ signedParityLanes(lanes) : result;
}

@inline function requiredFlagsLanes(v: v128): i32 {
  return i32(i16x8.extract_lane_u(v, 0)) &
    i32(i16x8.extract_lane_u(v, 1)) &
    i32(i16x8.extract_lane_u(v, 2)) &
    i32(i16x8.extract_lane_u(v, 3)) &
    i32(i16x8.extract_lane_u(v, 4)) &
    i32(i16x8.extract_lane_u(v, 5)) &
    i32(i16x8.extract_lane_u(v, 6)) &
    i32(i16x8.extract_lane_u(v, 7));
}

export function requiredFlags(p: usize, n: u32): i32 {
  let result: i32 = 0x79abcdef;
  if (HAND && n == 0) return result;
  let lanes = i32x4.splat(-1);
  while (n--) {
    const v = v128.load(p);
    if (HAND) lanes = v128.and(lanes, v);
    else result &= requiredFlagsLanes(v);
    p += 16;
  }
  return HAND ? result & requiredFlagsLanes(lanes) : result;
}

