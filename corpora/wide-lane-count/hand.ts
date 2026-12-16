@inline function first(kind: i32, x: v128): v128 {
  if (kind == 0) return v128.or(f32x4.lt(x, f32x4.splat(-1)), f32x4.gt(x, f32x4.splat(1)));
  if (kind == 1) return f32x4.ne(x, x);
  if (kind == 2) return v128.and(f64x2.ge(x, f64x2.splat(0)), f64x2.lt(x, f64x2.splat(0.001)));
  return i32x4.gt_u(x, i32x4.splat(0x71000000));
}

@inline function loud(x: v128): v128 {
  return f32x4.gt(f32x4.abs(x), f32x4.splat(1.5));
}

@inline function sub(kind: i32, count: v128, x: v128): v128 {
  return kind == 2 ? i64x2.sub(count, x) : i32x4.sub(count, x);
}

@inline function total32(x: v128): u32 {
  return u32(i32x4.extract_lane(x, 0) + i32x4.extract_lane(x, 1) +
    i32x4.extract_lane(x, 2) + i32x4.extract_lane(x, 3));
}

@inline function scan(kind: i32, dst: usize, src: usize, blocks: u32): void {
  let even = i32x4.splat(0), odd = i32x4.splat(0);
  let loudEven = i32x4.splat(0), loudOdd = i32x4.splat(0);
  if (blocks >= 4 && u64(src) + (u64(blocks) << 4) <= (u64(memory.size()) << 16)) {
    while (blocks >= 4) {
      const a = v128.load(src), b = v128.load(src, 16), c = v128.load(src, 32), d = v128.load(src, 48);
      even = sub(kind, sub(kind, even, first(kind, a)), first(kind, c));
      odd = sub(kind, sub(kind, odd, first(kind, b)), first(kind, d));
      if (kind == 1) {
        loudEven = i32x4.sub(i32x4.sub(loudEven, loud(a)), loud(c));
        loudOdd = i32x4.sub(i32x4.sub(loudOdd, loud(b)), loud(d));
      }
      src += 64;
      blocks -= 4;
    }
  }
  while (blocks--) {
    const x = v128.load(src);
    even = sub(kind, even, first(kind, x));
    if (kind == 1) loudEven = i32x4.sub(loudEven, loud(x));
    src += 16;
  }
  if (kind == 2) {
    const sum = i64x2.add(even, odd);
    store<u32>(dst, u32(i64x2.extract_lane(sum, 0) + i64x2.extract_lane(sum, 1)));
  } else store<u32>(dst, total32(i32x4.add(even, odd)));
  if (kind == 1) store<u32>(dst, total32(i32x4.add(loudEven, loudOdd)), 4);
}

export function audioClipCount(dst: usize, src: usize, unused: usize, blocks: u32): void {
  scan(0, dst, src, blocks);
}
export function floatSampleSummary(dst: usize, src: usize, unused: usize, blocks: u32): void {
  scan(1, dst, src, blocks);
}
export function telemetryCount(dst: usize, src: usize, unused: usize, blocks: u32): void {
  scan(2, dst, src, blocks);
}
export function integerWatermark(dst: usize, src: usize, unused: usize, blocks: u32): void {
  scan(3, dst, src, blocks);
}
