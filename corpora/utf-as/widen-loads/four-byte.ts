@inline function badLead(input: v128): v128 {
  return v128.xor(v128.and(input, i32x4.splat(0xf8)), i32x4.splat(0xf0));
}

@inline function writeSurrogates(out: usize, cp: v128): void {
  const biased = i32x4.sub(cp, i32x4.splat(0x10000));
  const highBits = i32x4.shr_u(biased, 10);
  const lowBits = v128.and(i32x4.shl(biased, 16), i32x4.splat(0x03ff0000));
  v128.store(out, v128.or(v128.or(highBits, lowBits), i32x4.splat(0xdc00d800)));
}

@inline function decodeFourByteGroup(src: usize, dst: usize): bool {
  const cap = <u64>memory.size() << 16;
  const sourceEnd = <u64>src + 48;
  const destEnd = <u64>dst + 48;
  if (sourceEnd > cap || destEnd > cap || (sourceEnd > dst && destEnd > src)) return false;
  const a = v128.load(src);
  const b = v128.load(src, 16);
  const c = v128.load(src, 32);
  if (v128.any_true(v128.or(v128.or(badLead(a), badLead(b)), badLead(c)))) return false;
  const p = codePoints(a), q = codePoints(b), r = codePoints(c);
  const lo = i32x4.min_u(i32x4.min_u(p, q), r);
  const hi = i32x4.max_u(i32x4.max_u(p, q), r);
  if (v128.any_true(v128.or(i32x4.lt_u(lo, i32x4.splat(0x10000)),
                            i32x4.gt_u(hi, i32x4.splat(0x10ffff))))) return false;
  writeSurrogates(dst, p);
  writeSurrogates(dst + 16, q);
  writeSurrogates(dst + 32, r);
  return true;
}
