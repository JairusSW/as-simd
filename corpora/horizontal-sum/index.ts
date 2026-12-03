// Return the wrapping sum of all lanes across the input records.
@inline function horizontal(v: v128): u32 {
  return u32(i32x4.extract_lane(v,0)) + u32(i32x4.extract_lane(v,1)) +
    u32(i32x4.extract_lane(v,2)) + u32(i32x4.extract_lane(v,3));
}
@inline function sumBytes(bytes: v128): v128 {
  return i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(bytes));
}

export function counters(_: usize, a: usize, b: usize, n: u32): u32 {
  let result: u32 = 0;
  let lanes = i32x4.splat(0);
  while (n--) {
    const value = v128.load(a);
    if (HAND) lanes = i32x4.add(lanes, value);
    else result += horizontal(value);
    a += 16;
  }
  return HAND ? horizontal(lanes) : result;
}

export function correlation(_: usize, a: usize, b: usize, n: u32): u32 {
  let result: u32 = 0;
  let lanes = i32x4.splat(0);
  while (n--) {
    const value = i32x4.dot_i16x8_s(v128.load(a), v128.load(b));
    if (HAND) lanes = i32x4.add(lanes, value);
    else result += horizontal(value);
    a += 16;
    b += 16;
  }
  return HAND ? horizontal(lanes) : result;
}

export function absoluteDifference(_: usize, a: usize, b: usize, n: u32): u32 {
  let result: u32 = 0;
  let lanes = i32x4.splat(0);
  while (n--) {
    const x = v128.load(a), y = v128.load(b);
    const value = sumBytes(i8x16.sub(i8x16.max_u(x, y), i8x16.min_u(x, y)));
    if (HAND) lanes = i32x4.add(lanes, value);
    else result += horizontal(value);
    a += 16;
    b += 16;
  }
  return HAND ? horizontal(lanes) : result;
}

export function brightness(_: usize, a: usize, b: usize, n: u32): u32 {
  let result: u32 = 0;
  let lanes = i32x4.splat(0);
  while (n--) {
    const value = sumBytes(v128.load(a));
    if (HAND) lanes = i32x4.add(lanes, value);
    else result += horizontal(value);
    a += 16;
  }
  return HAND ? horizontal(lanes) : result;
}
