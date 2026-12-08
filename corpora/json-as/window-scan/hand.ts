import { firstStringEvent as ordinaryScan } from "./index";

@inline function matches(p: usize): v128 {
  const bytes = i8x16.narrow_i16x8_s(v128.load(p), v128.load(p, 16));
  return v128.or(
    i8x16.lt_u(bytes, i8x16.splat(32)),
    v128.or(i8x16.eq(bytes, i8x16.splat(34)), i8x16.eq(bytes, i8x16.splat(92))),
  );
}

export function firstStringEvent(p: usize, end: usize): usize {
  for (let prefix = 0; prefix < 4 && p + 32 <= end; prefix++) {
    const mask = i8x16.bitmask(matches(p));
    if (mask) return p + (usize(ctz(mask)) << 1);
    p += 32;
  }
  if (end >= 128 && u64(end) <= u64(memory.size()) << 16) {
    while (p <= end - 128) {
      const left = v128.or(matches(p), matches(p + 32));
      const right = v128.or(matches(p + 64), matches(p + 96));
      const union = v128.or(left, right);
      if (HAND_BITS ? i8x16.bitmask(union) != 0 : v128.any_true(union)) break;
      p += 128;
    }
  }
  return ordinaryScan(p, end);
}
