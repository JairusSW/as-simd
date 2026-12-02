// Batch four ASCII packs before returning to the general transcoder.
function asciiPrefix(src: usize, dst: usize, units: i32): i32 {
  if (units < 64 || units > 0x3fffffff) return 0;
  const limit = u64(memory.size()) << 16;
  const srcEnd = u64(src) + (u64(units) << 1);
  const dstEnd = u64(dst) + u64(units);
  if (srcEnd > limit || dstEnd > limit || (srcEnd > dst && dstEnd > src)) return 0;
  const mask = i16x8.splat(-128);
  let i = 0;
  while (units - i >= 64) {
    const p = src + (usize(i) << 1);
    const a = v128.load(p), b = v128.load(p, 16);
    const c = v128.load(p, 32), d = v128.load(p, 48);
    const e = v128.load(p, 64), f = v128.load(p, 80);
    const g = v128.load(p, 96), h = v128.load(p, 112);
    const low = v128.or(v128.or(a, b), v128.or(c, d));
    const high = v128.or(v128.or(e, f), v128.or(g, h));
    if (v128.any_true(v128.and(v128.or(low, high), mask))) break;
    const out = dst + usize(i);
    v128.store(out, i8x16.narrow_i16x8_u(a, b));
    v128.store(out, i8x16.narrow_i16x8_u(c, d), 16);
    v128.store(out, i8x16.narrow_i16x8_u(e, f), 32);
    v128.store(out, i8x16.narrow_i16x8_u(g, h), 48);
    i += 64;
  }
  return i;
}
