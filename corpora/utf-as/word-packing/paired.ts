// Keep the original store widths, including the writes before a trap.
@inline function widenWord(w: u64): v128 {
  return i16x8.extend_low_i8x16_u(i64x2.splat(w));
}
@inline function packWords(out: usize, first: u64, second: u64): void {
  const v = i64x2.replace_lane(i64x2.splat(first), 1, second);
  const packed = i8x16.shuffle(v, v, 0,2,4,6,8,10,12,14,0,2,4,6,8,10,12,14);
  store<u32>(out, i32x4.extract_lane(packed, 0));
  store<u32>(out, i32x4.extract_lane(packed, 1), 4);
}
