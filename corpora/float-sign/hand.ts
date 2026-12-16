@inline function product(kind: i32, x: v128, y: v128): v128 {
  return kind == 2 ? f64x2.mul(x, y) : f32x4.mul(x, y);
}

@inline function add(kind: i32, sum: v128, term: v128): v128 {
  return kind == 2 ? f64x2.add(sum, term) : f32x4.add(sum, term);
}

@inline function signs(kind: i32, x: v128): v128 {
  return kind == 2 ? i64x2.shr_u(x, 63) : i32x4.shr_u(x, 31);
}

@inline function countAdd(kind: i32, x: v128, y: v128): v128 {
  return kind == 2 ? i64x2.add(x, y) : i32x4.add(x, y);
}

@inline function analyze(kind: i32, dst: usize, a: usize, b: usize, blocks: u32): void {
  let lanes = i32x4.splat(0), even = i32x4.splat(0), odd = i32x4.splat(0);
  let tail: u32 = 0;
  if (blocks >= 4) {
    const bytes = u64(blocks) << 4;
    const limit = u64(memory.size()) << 16;
    if (u64(a) + bytes <= limit && ((kind != 1 && kind != 3) || u64(b) + bytes <= limit)) {
      while (blocks >= 4) {
        const x0 = v128.load(a), x1 = v128.load(a, 16), x2 = v128.load(a, 32), x3 = v128.load(a, 48);
        const p0 = product(kind, x0, kind == 1 ? v128.load(b) : x0);
        const p1 = product(kind, x1, kind == 1 ? v128.load(b, 16) : x1);
        const p2 = product(kind, x2, kind == 1 ? v128.load(b, 32) : x2);
        const p3 = product(kind, x3, kind == 1 ? v128.load(b, 48) : x3);
        even = countAdd(kind, countAdd(kind, even, signs(kind, kind == 3 ? v128.load(b) : x0)),
          signs(kind, kind == 3 ? v128.load(b, 32) : x2));
        odd = countAdd(kind, countAdd(kind, odd, signs(kind, kind == 3 ? v128.load(b, 16) : x1)),
          signs(kind, kind == 3 ? v128.load(b, 48) : x3));
        lanes = add(kind, add(kind, add(kind, add(kind, lanes, p0), p1), p2), p3);
        a += 64;
        if (kind == 1 || kind == 3) b += 64;
        blocks -= 4;
      }
    }
  }
  while (blocks--) {
    const x = v128.load(a);
    lanes = add(kind, lanes, product(kind, x, kind == 1 ? v128.load(b) : x));
    tail += popcnt(kind == 2 ? i64x2.bitmask(x) : i32x4.bitmask(kind == 3 ? v128.load(b) : x));
    a += 16;
    if (kind == 1 || kind == 3) b += 16;
  }
  const total = countAdd(kind, even, odd);
  if (kind == 2) tail += u32(i64x2.extract_lane(total, 0) + i64x2.extract_lane(total, 1));
  else tail += u32(i32x4.extract_lane(total, 0) + i32x4.extract_lane(total, 1) +
    i32x4.extract_lane(total, 2) + i32x4.extract_lane(total, 3));
  v128.store(dst, lanes);
  store<u32>(dst, tail, 16);
}

export function energyPolarity32(dst: usize, a: usize, b: usize, blocks: u32): void {
  analyze(0, dst, a, b, blocks);
}
export function correlationPolarity32(dst: usize, a: usize, b: usize, blocks: u32): void {
  analyze(1, dst, a, b, blocks);
}
export function energyPolarity64(dst: usize, a: usize, b: usize, blocks: u32): void {
  analyze(2, dst, a, b, blocks);
}
export function separatePolarity32(dst: usize, a: usize, b: usize, blocks: u32): void {
  analyze(3, dst, a, b, blocks);
}
