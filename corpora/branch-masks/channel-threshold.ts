@inline
function rgba(r: i8, g: i8, b: i8, a: i8): v128 {
  return i8x16(r, g, b, a, r, g, b, a, r, g, b, a, r, g, b, a);
}

@inline
function stereo(left: i16, right: i16): v128 {
  return i16x8(left, right, left, right, left, right, left, right);
}

export function highlights(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (isDefined(HAND_CHANNEL_BIAS)) {
      v128.store(dst, i8x16.gt_u(x, rgba(-92, -103, 117, -1)));
    } else {
      const balance = i8x16.add_sat_u(x, rgba(24, 16, 8, 0));
      const tint = i8x16.add_sat_u(balance, rgba(12, 11, 3, 0));
      v128.store(dst, i8x16.gt_u(tint, rgba(-56, -76, -128, -1)));
    }
    src += 16;
    dst += 16;
  }
}

export function maskedColor(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (isDefined(HAND_CHANNEL_BIAS)) {
      v128.store(dst, v128.or(i8x16.gt_u(x, rgba(-1, -78, -1, 30)), rgba(-1, 0, 0, 0)));
    } else {
      const lift = i8x16.add_sat_u(x, rgba(48, 40, 24, 0));
      const level = i8x16.sub_sat_u(lift, rgba(8, 8, 16, 0));
      const limit = i8x16.min_u(level, rgba(20, -40, -21, -1));
      v128.store(dst, i8x16.lt_u(rgba(12, -46, -16, 30), limit));
    }
    src += 16;
    dst += 16;
  }
}

export function quietStereo(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (isDefined(HAND_CHANNEL_BIAS)) {
      v128.store(dst, i16x8.le_s(x, stereo(6000, -2000)));
    } else {
      const adjustment = i16x8.add_sat_s(x, stereo(4000, -7000));
      const offset = i16x8.add_sat_s(adjustment, stereo(2000, -3000));
      v128.store(dst, i16x8.le_s(offset, stereo(12000, -12000)));
    }
    src += 16;
    dst += 16;
  }
}

export function headroom(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (isDefined(HAND_CHANNEL_BIAS)) {
      v128.store(dst, i16x8.le_s(x, stereo(32767, 16000)));
    } else {
      const equalized = i16x8.add_sat_s(x, stereo(7000, 1000));
      const leveled = i16x8.add_sat_s(equalized, stereo(5000, 3000));
      const limit = i16x8.min_s(leveled, stereo(28000, 24000));
      v128.store(dst, i16x8.ge_s(stereo(30000, 20000), limit));
    }
    src += 16;
    dst += 16;
  }
}
