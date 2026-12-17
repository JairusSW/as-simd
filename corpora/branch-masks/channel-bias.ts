@inline
function rgba(r: i8, g: i8, b: i8, a: i8): v128 {
  return i8x16(r, g, b, a, r, g, b, a, r, g, b, a, r, g, b, a);
}

@inline
function stereo(left: i16, right: i16): v128 {
  return i16x8(left, right, left, right, left, right, left, right);
}

export function tint(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (isDefined(HAND_CHANNEL_BIAS)) {
      v128.store(dst, i8x16.add_sat_u(x, rgba(36, 27, 11, 0)));
    } else {
      const balance = i8x16.add_sat_u(x, rgba(24, 16, 8, 0));
      v128.store(dst, i8x16.add_sat_u(balance, rgba(12, 11, 3, 0)));
    }
    src += 16;
    dst += 16;
  }
}

export function colorKnee(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (isDefined(HAND_CHANNEL_BIAS)) {
      v128.store(dst, i8x16.add(i8x16.min_u(x, rgba(0, -72, -29, -1)), rgba(20, 32, 8, 0)));
    } else {
      const lift = i8x16.add_sat_u(x, rgba(48, 40, 24, 0));
      const level = i8x16.sub_sat_u(lift, rgba(8, 8, 16, 0));
      v128.store(dst, i8x16.min_u(level, rgba(20, -40, -21, -1)));
    }
    src += 16;
    dst += 16;
  }
}

export function stereoOffset(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (isDefined(HAND_CHANNEL_BIAS)) {
      v128.store(dst, i16x8.add_sat_s(x, stereo(6000, -10000)));
    } else {
      const adjustment = i16x8.add_sat_s(x, stereo(4000, -7000));
      v128.store(dst, i16x8.add_sat_s(adjustment, stereo(2000, -3000)));
    }
    src += 16;
    dst += 16;
  }
}

export function stereoLimiter(dst: usize, src: usize, _: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    if (isDefined(HAND_CHANNEL_BIAS)) {
      v128.store(dst, i16x8.add(i16x8.min_s(x, stereo(16000, 20000)), stereo(12000, 4000)));
    } else {
      const equalized = i16x8.add_sat_s(x, stereo(7000, 1000));
      const leveled = i16x8.add_sat_s(equalized, stereo(5000, 3000));
      v128.store(dst, i16x8.min_s(leveled, stereo(28000, 24000)));
    }
    src += 16;
    dst += 16;
  }
}
