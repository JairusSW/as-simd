// This prefix has the same 64-byte step and 16-byte margin as utf-as.
@inline function expandPrefix(src: usize, len: i32, dst: usize): i32 {
  if (len < 80 || len > 0x3fffffff) return 0;
  const limit = <u64>memory.size() << 16;
  const srcEnd = <u64>src + <u32>len;
  const dstEnd = <u64>dst + (<u64>len << 1);
  if (srcEnd > limit || dstEnd > limit || (srcEnd > dst && dstEnd > src)) return 0;
  let pos = 0;
  while (pos + 80 <= len) {
    const p = src + <usize>pos;
    const a = v128.load8x8_u(p);
    const b = v128.load8x8_u(p, 8);
    const c = v128.load8x8_u(p, 16);
    const d = v128.load8x8_u(p, 24);
    const e = v128.load8x8_u(p, 32);
    const f = v128.load8x8_u(p, 40);
    const g = v128.load8x8_u(p, 48);
    const h = v128.load8x8_u(p, 56);
    const bits = v128.or(v128.or(v128.or(a, b), v128.or(c, d)),
                        v128.or(v128.or(e, f), v128.or(g, h)));
    if (REDUCE_BITS
      ? v128.any_true(v128.and(bits, i16x8.splat(128)))
      : i8x16.bitmask(bits) != 0) break;
    const out = dst + (<usize>pos << 1);
    v128.store(out, a);
    v128.store(out, b, 16);
    v128.store(out, c, 32);
    v128.store(out, d, 48);
    v128.store(out, e, 64);
    v128.store(out, f, 80);
    v128.store(out, g, 96);
    v128.store(out, h, 112);
    pos += 64;
  }
  return pos;
}
