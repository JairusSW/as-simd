@inline function depth(x: v128, seed: u32): u32 {
  const lo = min<u32>(i32x4.extract_lane(x, 0), i32x4.extract_lane(x, 1));
  const hi = min<u32>(i32x4.extract_lane(x, 2), i32x4.extract_lane(x, 3));
  return min<u32>(seed, min<u32>(lo, hi));
}

@inline function peak(x: v128, seed: i32): i32 {
  const a = max<i32>(i16x8.extract_lane_s(x, 0), i16x8.extract_lane_s(x, 1));
  const b = max<i32>(i16x8.extract_lane_s(x, 2), i16x8.extract_lane_s(x, 3));
  const c = max<i32>(i16x8.extract_lane_s(x, 4), i16x8.extract_lane_s(x, 5));
  const d = max<i32>(i16x8.extract_lane_s(x, 6), i16x8.extract_lane_s(x, 7));
  return max<i32>(seed, max<i32>(max<i32>(a, b), max<i32>(c, d)));
}

@inline function brightness(x: v128, seed: u32): u32 {
  const a = max<u32>(i8x16.extract_lane_u(x, 0), i8x16.extract_lane_u(x, 1));
  const b = max<u32>(i8x16.extract_lane_u(x, 2), i8x16.extract_lane_u(x, 3));
  const c = max<u32>(i8x16.extract_lane_u(x, 4), i8x16.extract_lane_u(x, 5));
  const d = max<u32>(i8x16.extract_lane_u(x, 6), i8x16.extract_lane_u(x, 7));
  const e = max<u32>(i8x16.extract_lane_u(x, 8), i8x16.extract_lane_u(x, 9));
  const f = max<u32>(i8x16.extract_lane_u(x, 10), i8x16.extract_lane_u(x, 11));
  const g = max<u32>(i8x16.extract_lane_u(x, 12), i8x16.extract_lane_u(x, 13));
  const h = max<u32>(i8x16.extract_lane_u(x, 14), i8x16.extract_lane_u(x, 15));
  return max<u32>(seed, max<u32>(max<u32>(max<u32>(a, b), max<u32>(c, d)), max<u32>(max<u32>(e, f), max<u32>(g, h))));
}

@inline function combine<T>(a: v128, b: v128): v128 {
  if (sizeof<T>() == 1) return i8x16.max_u(a, b);
  if (sizeof<T>() == 2) return i16x8.max_s(a, b);
  return i32x4.min_u(a, b);
}

@inline function hand<T>(src: usize, blocks: u32, identity: v128): v128 {
  let a = identity, b = identity, c = identity, d = identity;
  while (blocks >= 4) {
    a = combine<T>(a, v128.load(src));
    b = combine<T>(b, v128.load(src, 16));
    c = combine<T>(c, v128.load(src, 32));
    d = combine<T>(d, v128.load(src, 48));
    src += 64;
    blocks -= 4;
  }
  a = combine<T>(combine<T>(a, b), combine<T>(c, d));
  while (blocks--) {
    a = combine<T>(a, v128.load(src));
    src += 16;
  }
  return a;
}

export function minimumDepth(dst: usize, src: usize, blocks: u32): void {
  let result = load<u32>(dst, 4);
  if (HAND) {
    if (blocks != 0) result = depth(hand<u32>(src, blocks, i32x4.splat(-1)), result);
  } else {
    if (isDefined(INDEXED)) {
      for (let i: u32 = 0; i < blocks; ++i) {
        result = depth(v128.load(src + (usize(i) << 4)), result);
      }
    } else {
      while (blocks--) {
        result = depth(v128.load(src), result);
        src += 16;
      }
    }
  }
  store<u32>(dst, result);
}

export function pcmPeak(dst: usize, src: usize, blocks: u32): void {
  let result = load<i32>(dst, 4);
  if (HAND) {
    if (blocks != 0) result = peak(hand<i16>(src, blocks, i16x8.splat(-32768)), result);
  } else {
    if (isDefined(INDEXED)) {
      for (let i: u32 = 0; i < blocks; ++i) {
        const offset: usize = usize(i) << 4;
        result = peak(v128.load(offset + src), result);
      }
    } else {
      while (blocks--) {
        result = peak(v128.load(src), result);
        src += 16;
      }
    }
  }
  store<i32>(dst, result);
}

export function maximumLuma(dst: usize, src: usize, blocks: u32): void {
  let result = load<u32>(dst, 4);
  if (HAND) {
    if (blocks != 0) result = brightness(hand<u8>(src, blocks, i8x16.splat(0)), result);
  } else {
    if (isDefined(INDEXED)) {
      for (let i: u32 = 0; i < blocks; ++i) {
        result = brightness(v128.load(src + (usize(i) << 4)), result);
      }
    } else {
      while (blocks--) {
        result = brightness(v128.load(src), result);
        src += 16;
      }
    }
  }
  store<u32>(dst, result);
}
