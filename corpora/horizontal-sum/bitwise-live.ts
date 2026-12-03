// Reading the running aggregate in a later address or publishing it on every
// iteration makes its scalar value observable before loop exit.
export function feedback(p: usize, n: u32, out: usize, parity: i32): i32 {
  while (n--) {
    const v = v128.load(p + usize(parity & 7));
    parity ^= i32x4.extract_lane(v, 1) ^ i32x4.extract_lane(v, 3) ^
              i32x4.extract_lane(v, 2) ^ i32x4.extract_lane(v, 0);
    store<i32>(out, parity);
    p += 16;
  }
  return parity;
}

export function mixed(p: usize, n: u32, flags: i32): i32 {
  while (n--) {
    const v = v128.load(p);
    flags |= i32x4.extract_lane(v, 0) | i32x4.extract_lane(v, 1) |
            (i32x4.extract_lane(v, 2) ^ i32x4.extract_lane(v, 3));
    p += 16;
  }
  return flags;
}
