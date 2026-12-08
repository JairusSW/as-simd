// Both 16-byte loads stay inside the 14 UTF-16 code units.
@inline
export function fraction14(p: usize): u64 {
  const a = i16x8.sub(v128.load(p), i16x8.splat(48));
  if (FRACTION_MODE == 2) {
    const d = load<u64>(p, 16) - 0x0030_0030_0030_0030;
    const t = <u64>load<u32>(p, 24) - 0x0030_0030;
    const invalid = d | (d + 0x0006_0006_0006_0006) | t | (t + 0x0006_0006);
    if ((invalid & 0xfff0_fff0_fff0_fff0) || v128.any_true(i16x8.gt_u(a, i16x8.splat(9))))
      return u64.MAX_VALUE;
    const pairs = i32x4.dot_i16x8_s(a, i16x8(1000, 100, 10, 1, 1000, 100, 10, 1));
    const high = (i32x4.extract_lane(pairs, 0) + i32x4.extract_lane(pairs, 1)) * 10000
      + i32x4.extract_lane(pairs, 2) + i32x4.extract_lane(pairs, 3);
    const four = ((d * 10 + (d >> 16)) & 0x000000ff000000ff) * 0x0000006400000001;
    const last = <u32>(t & 15) * 10 + <u32>(t >> 16);
    return <u64>high * 1000000 + (four >> 32) * 100 + <u64>last;
  }
  const b = i16x8.sub(v128.load(p, 12), i16x8.splat(48));
  const max = i16x8.splat(9);
  if (v128.any_true(v128.or(i16x8.gt_u(a, max), i16x8.gt_u(b, max)))) return u64.MAX_VALUE;
  const high = i32x4.dot_i16x8_s(a, i16x8(1000, 100, 10, 1, 1000, 100, 10, 1));
  const low = i32x4.dot_i16x8_s(b, i16x8(0, 0, 10, 1, 1000, 100, 10, 1));
  if (FRACTION_MODE == 1) {
    const left = i32x4.add(high, i32x4.shuffle(high, high, 1, 0, 3, 2));
    const right = i32x4.add(low, i32x4.shuffle(low, low, 1, 0, 3, 2));
    const hi = i32x4.extract_lane(left, 0) * 10000 + i32x4.extract_lane(left, 2);
    const lo = i32x4.extract_lane(right, 0) * 10000 + i32x4.extract_lane(right, 2);
    return <u64>hi * 1000000 + <u64>lo;
  }
  const h0 = i32x4.extract_lane(high, 0) + i32x4.extract_lane(high, 1);
  const h1 = i32x4.extract_lane(high, 2) + i32x4.extract_lane(high, 3);
  const l0 = i32x4.extract_lane(low, 1);
  const l1 = i32x4.extract_lane(low, 2) + i32x4.extract_lane(low, 3);
  return <u64>(h0 * 10000 + h1) * 1000000 + <u64>(l0 * 10000 + l1);
}
