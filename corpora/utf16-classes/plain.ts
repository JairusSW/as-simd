
@inline function jsonEscapesMask(x: v128): v128 {
  return v128.or(
    i16x8.lt_u(x, i16x8.splat(32)),
    v128.or(i16x8.eq(x, i16x8.splat(34)), i16x8.eq(x, i16x8.splat(92))),
  );
}

export function jsonEscapes(p: usize, blocks: u32): u32 {
  let total: u32 = 0;
  while (blocks >= 2) {
    const a = v128.load(p);
    const b = v128.load(p + 16);
    total +=
      popcnt(i16x8.bitmask(jsonEscapesMask(a))) +
      popcnt(i16x8.bitmask(jsonEscapesMask(b)));
    p += 32;
    blocks -= 2;
  }
  if (blocks) total += popcnt(i16x8.bitmask(jsonEscapesMask(v128.load(p))));
  return total;
}


@inline function jsonWhitespaceMask(x: v128): v128 {
  return v128.or(
    v128.or(i16x8.eq(x, i16x8.splat(9)), i16x8.eq(x, i16x8.splat(10))),
    v128.or(i16x8.eq(x, i16x8.splat(13)), i16x8.eq(x, i16x8.splat(32))),
  );
}

export function jsonWhitespace(p: usize, blocks: u32): u32 {
  let total: u32 = 0;
  while (blocks >= 2) {
    const a = v128.load(p);
    const b = v128.load(p + 16);
    total +=
      popcnt(i16x8.bitmask(jsonWhitespaceMask(a))) +
      popcnt(i16x8.bitmask(jsonWhitespaceMask(b)));
    p += 32;
    blocks -= 2;
  }
  if (blocks) total += popcnt(i16x8.bitmask(jsonWhitespaceMask(v128.load(p))));
  return total;
}


@inline function hexDigitsMask(x: v128): v128 {
  const digit = v128.and(
    i16x8.ge_u(x, i16x8.splat(48)),
    i16x8.le_u(x, i16x8.splat(57)),
  );
  const upper = v128.and(
    i16x8.ge_u(x, i16x8.splat(65)),
    i16x8.le_u(x, i16x8.splat(70)),
  );
  const lower = v128.and(
    i16x8.ge_u(x, i16x8.splat(97)),
    i16x8.le_u(x, i16x8.splat(102)),
  );
  return v128.or(digit, v128.or(upper, lower));
}

export function hexDigits(p: usize, blocks: u32): u32 {
  let total: u32 = 0;
  while (blocks >= 2) {
    const a = v128.load(p);
    const b = v128.load(p + 16);
    total +=
      popcnt(i16x8.bitmask(hexDigitsMask(a))) +
      popcnt(i16x8.bitmask(hexDigitsMask(b)));
    p += 32;
    blocks -= 2;
  }
  if (blocks) total += popcnt(i16x8.bitmask(hexDigitsMask(v128.load(p))));
  return total;
}
