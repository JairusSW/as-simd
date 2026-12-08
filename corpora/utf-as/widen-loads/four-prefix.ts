import { utf8_to_utf16le as plain } from "utf-as/assembly/utf/utf8";
export { utf16le_to_utf8 } from "utf-as/assembly/utf/utf8";

// A full 64-byte input window proves five consecutive 12-byte iterations.
// Leave the last four bytes for the next iteration, as the generic loop does.
@inline function validFourByteShape(input: v128): v128 {
  const classMask = i32x4.splat(0xc0c0c0f8);
  const tags = i32x4.splat(0x808080f0);
  return v128.xor(v128.and(input, classMask), tags);
}

@inline function surrogatePair(cp: v128): v128 {
  const biased = i32x4.sub(cp, i32x4.splat(0x10000));
  const high = i32x4.shr_u(biased, 10);
  const low = v128.and(i32x4.shl(biased, 16), i32x4.splat(0x03ff0000));
  return v128.or(v128.or(high, low), i32x4.splat(0xdc00d800));
}

function finishFourBytePrefix(src: usize, len: i32, dst: usize): i32 {
  const limit = <u64>memory.size() << 16;
  const srcEnd = <u64>src + <u32>len;
  const dstEnd = <u64>dst + (<u64>len << 1);
  if (srcEnd > limit || dstEnd > limit || (srcEnd > dst && dstEnd > src)) return 0;
  let pos = 0;
  while (len - pos >= 80) {
    const ptr = src + <usize>pos;
    const a = v128.load(ptr);
    const b = v128.load(ptr, 16);
    const c = v128.load(ptr, 32);
    const d = v128.load(ptr, 48);
    const tags = v128.or(v128.or(validFourByteShape(a), validFourByteShape(b)),
                         v128.or(validFourByteShape(c), validFourByteShape(d)));
    if (v128.any_true(tags)) break;
    const p = codePoints(a), q = codePoints(b), r = codePoints(c), s = codePoints(d);
    const lo = i32x4.min_u(i32x4.min_u(p, q), i32x4.min_u(r, s));
    const hi = i32x4.max_u(i32x4.max_u(p, q), i32x4.max_u(r, s));
    if (v128.any_true(v128.or(i32x4.lt_u(lo, i32x4.splat(0x10000)),
                              i32x4.gt_u(hi, i32x4.splat(0x10ffff))))) break;
    const out = dst + <usize>pos;
    v128.store(out, surrogatePair(p));
    v128.store(out, surrogatePair(q), 16);
    v128.store(out, surrogatePair(r), 32);
    const tail = surrogatePair(s);
    v128.store64_lane(out, tail, 0, 48);
    v128.store32_lane(out, tail, 2, 56);
    pos += 60;
  }
  return pos;
}

export function utf8_to_utf16le(src: usize, len: i32, dst: usize): i32 {
  let pos = 0;
  if (len >= 128 && len <= 0x3fffffff && <u64>src + 8 <= (<u64>memory.size() << 16) &&
      ((load<u64>(src) ^ 0x808080f0808080f0) & 0xc0c0c0f8c0c0c0f8) == 0) {
    pos = finishFourBytePrefix(src, len, dst);
  }
  const rest = plain(src + <usize>pos, len - pos, dst + <usize>pos);
  return rest < 0 ? rest : (pos >> 1) + rest;
}
