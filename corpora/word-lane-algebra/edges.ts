export function apply(op: i32, dst: usize, left: usize, right: usize): void {
  const a = v128.load(left);
  const b = v128.load(right);
  switch (op) {
    case 0: v128.store(dst, i8x16.abs(a)); return;
    case 1: v128.store(dst, i16x8.abs(a)); return;
    case 2: v128.store(dst, v128.abs<i32>(a)); return;
    case 3: v128.store(dst, i8x16.add_sat_u(a, b)); return;
    case 4: v128.store(dst, i16x8.add_sat_u(a, b)); return;
    case 5: v128.store(dst, i8x16.sub_sat_u(a, b)); return;
    case 6: v128.store(dst, i16x8.sub_sat_u(a, b)); return;
    case 7: v128.store(dst, i8x16.min_s(a, b)); return;
    case 8: v128.store(dst, i8x16.max_u(a, b)); return;
    case 9: v128.store(dst, i16x8.min_u(a, b)); return;
    case 10: v128.store(dst, i16x8.max_s(a, b)); return;
    case 11: v128.store(dst, i32x4.max_u(a, b)); return;
    case 12: v128.store(dst, i32x4.min_s(a, b)); return;
    case 13: v128.store(dst, i8x16.gt_u(a, i8x16.splat(-45))); return;
    case 14: v128.store(dst, i8x16.le_s(a, i8x16.splat(-45))); return;
    case 15: v128.store(dst, i8x16.lt_u(i8x16.splat(95), a)); return;
    case 16: v128.store(dst, i8x16.ge_s(i8x16.splat(-45), a)); return;
    case 17: v128.store(dst, i16x8.ge_u(a, i16x8.splat(-1))); return;
    case 18: v128.store(dst, i16x8.lt_s(a, i16x8.splat(-32768))); return;
    case 19: v128.store(dst, v128.le<u32>(v128.splat<i32>(1), a)); return;
    case 20: v128.store(dst, i32x4.gt_s(a, i32x4.splat(2147483647))); return;
    case 21: v128.store(dst, i16x8.lt_u(a, i16x8.splat(-1205))); return;
    case 22: v128.store(dst, i32x4.ge_u(a, i32x4.splat(-2147483648))); return;
    case 23: v128.store(dst, v128.gt<u8>(a, v128.splat<u8>(211))); return;
    case 24: v128.store(dst, v128.ge<u16>(v128.splat<u16>(55296), a)); return;
    case 25: v128.store(dst, i8x16.min_s(a, i8x16.splat(-45))); return;
    case 26: v128.store(dst, i8x16.max_s(i8x16.splat(23), a)); return;
    case 27: v128.store(dst, i16x8.min_s(a, i16x8.splat(11000))); return;
    case 28: v128.store(dst, i16x8.max_s(i16x8.splat(-11000), a)); return;
    case 29: v128.store(dst, v128.min<u16>(v128.splat<u16>(55296), a)); return;
    case 30: v128.store(dst, i32x4.max_u(a, i32x4.splat(-2147483648))); return;
    case 31: v128.store(dst, i32x4.min_s(i32x4.splat(-1), a)); return;
    case 32: v128.store(dst, i8x16.min_u(i8x16.splat(-45), a)); return;
    case 33: v128.store(dst, i8x16.add_sat_u(a, i8x16.splat(24))); return;
    case 34: v128.store(dst, i8x16.add_sat_u(i8x16.splat(-45), a)); return;
    case 35: v128.store(dst, i8x16.sub_sat_u(a, i8x16.splat(24))); return;
    case 36: v128.store(dst, i8x16.sub_sat_u(a, i8x16.splat(-45))); return;
    case 37: v128.store(dst, v128.add_sat<u16>(a, v128.splat<u16>(55296))); return;
    case 38: v128.store(dst, i16x8.sub_sat_u(a, i16x8.splat(65))); return;
  }
  unreachable();
}
