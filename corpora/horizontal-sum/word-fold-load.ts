function lanesOr(v: v128): u32 {
  return u32(i16x8.extract_lane_u(v, 0)) | u32(i16x8.extract_lane_u(v, 1)) |
         u32(i16x8.extract_lane_u(v, 2)) | u32(i16x8.extract_lane_u(v, 3)) |
         u32(i16x8.extract_lane_u(v, 4)) | u32(i16x8.extract_lane_u(v, 5)) |
         u32(i16x8.extract_lane_u(v, 6)) | u32(i16x8.extract_lane_u(v, 7));
}

function lanesAnd(v: v128): i32 {
  return i32(v128.extract_lane<i16>(v, 0)) & i32(v128.extract_lane<i16>(v, 1)) &
         i32(v128.extract_lane<i16>(v, 2)) & i32(v128.extract_lane<i16>(v, 3)) &
         i32(v128.extract_lane<i16>(v, 4)) & i32(v128.extract_lane<i16>(v, 5)) &
         i32(v128.extract_lane<i16>(v, 6)) & i32(v128.extract_lane<i16>(v, 7));
}

function lanesXor(v: v128): u32 {
  return u32(i32x4.extract_lane(v, 0) ^ i32x4.extract_lane(v, 1) ^
             i32x4.extract_lane(v, 2) ^ i32x4.extract_lane(v, 3));
}

function altered(v: v128): u32 {
  store<u8>(17, 255);
  return lanesXor(v);
}

let reads: u32 = 0;
@inline function next(p: usize): usize {
  return p + reads++;
}

export function readOr(p: usize): u32 {
  return lanesOr(v128.load(p, 3));
}

export function readAndSnapshot(p: usize): i32 {
  reads = 0;
  const v = v128.load(next(p), 3);
  store<u64>(p + 3, 0);
  return lanesAnd(v) ^ i32(reads);
}

export function readRepeated(p: usize): u32 {
  const v = v128.load(p, 3);
  const first = lanesXor(v);
  store<u64>(p + 3, 0x12345678);
  return first + lanesXor(v);
}

export function readAltered(p: usize): u32 {
  return altered(v128.load(p, 3));
}

export function readShadowed(p: usize): u32 {
  const lanesOr = (v: v128): u32 => u32(i16x8.extract_lane_u(v, 0));
  return lanesOr(v128.load(p, 3));
}
