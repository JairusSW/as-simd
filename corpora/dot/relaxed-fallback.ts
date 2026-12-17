
@inline function automatic(dst: usize, ap: usize, bp: usize, cp: usize): void {
  v128.store(
    dst,
    i32x4.relaxed_dot_i8x16_i7x16_add_s(
      v128.load(ap),
      v128.load(bp),
      v128.load(cp),
    ),
  );
}

@inline function splitParity(
  dst: usize,
  ap: usize,
  bp: usize,
  cp: usize,
): void {
  const a = v128.load(ap),
    b = v128.load(bp),
    c = v128.load(cp);
  const evenA = i16x8.shr_s(i16x8.shl(a, 8), 8),
    evenB = i16x8.shr_s(i16x8.shl(b, 8), 8);
  const oddA = i16x8.shr_s(a, 8),
    oddB = i16x8.shr_s(b, 8);
  const even = i32x4.dot_i16x8_s(evenA, evenB),
    odd = i32x4.dot_i16x8_s(oddA, oddB);
  v128.store(dst, i32x4.add(i32x4.add(even, odd), c));
}

@inline function splitHalves(
  dst: usize,
  ap: usize,
  bp: usize,
  cp: usize,
): void {
  const a = v128.load(ap),
    b = v128.load(bp),
    c = v128.load(cp);
  const lo = i32x4.dot_i16x8_s(
    i16x8.extend_low_i8x16_s(a),
    i16x8.extend_low_i8x16_s(b),
  );
  const hi = i32x4.dot_i16x8_s(
    i16x8.extend_high_i8x16_s(a),
    i16x8.extend_high_i8x16_s(b),
  );
  const x = i32x4.shuffle(lo, hi, 0, 2, 4, 6),
    y = i32x4.shuffle(lo, hi, 1, 3, 5, 7);
  v128.store(dst, i32x4.add(i32x4.add(x, y), c));
}


@inline function pairwise(dst: usize, ap: usize, bp: usize, cp: usize): void {
  const a = v128.load(ap),
    b = v128.load(bp),
    c = v128.load(cp);
  const lo = i32x4.extadd_pairwise_i16x8_s(i16x8.extmul_low_i8x16_s(a, b));
  const hi = i32x4.extadd_pairwise_i16x8_s(i16x8.extmul_high_i8x16_s(a, b));
  const even = i32x4.shuffle(lo, hi, 0, 2, 4, 6),
    odd = i32x4.shuffle(lo, hi, 1, 3, 5, 7);
  v128.store(dst, i32x4.add(i32x4.add(even, odd), c));
}

export function scan_pairwise(
  dst: usize,
  a: usize,
  b: usize,
  c: usize,
  bytes: usize,
): void {
  for (let pos: usize = 0; pos < bytes; pos += 16)
    pairwise(dst + pos, a + pos, b + pos, c + pos);
}

export function scan_automatic(
  dst: usize,
  a: usize,
  b: usize,
  c: usize,
  bytes: usize,
): void {
  for (let pos: usize = 0; pos < bytes; pos += 16)
    automatic(dst + pos, a + pos, b + pos, c + pos);
}

export function scan_splitParity(
  dst: usize,
  a: usize,
  b: usize,
  c: usize,
  bytes: usize,
): void {
  for (let pos: usize = 0; pos < bytes; pos += 16)
    splitParity(dst + pos, a + pos, b + pos, c + pos);
}

export function scan_splitHalves(
  dst: usize,
  a: usize,
  b: usize,
  c: usize,
  bytes: usize,
): void {
  for (let pos: usize = 0; pos < bytes; pos += 16)
    splitHalves(dst + pos, a + pos, b + pos, c + pos);
}
