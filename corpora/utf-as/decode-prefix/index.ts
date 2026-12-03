import { utf8_to_utf16le as decode } from "utf-as/assembly/utf/utf8";
export { utf16le_to_utf8 } from "utf-as/assembly/utf/utf8";

@inline function words32(p: usize): u64 {
  return (load<u64>(p) | load<u64>(p, 8)) | (load<u64>(p, 16) | load<u64>(p, 24));
}
@inline function vectors32(p: usize): v128 {
  return v128.or(v128.load(p), v128.load(p, 16));
}
@inline function highBits(p: usize): bool {
  if (GP == 2) return ((words32(p) | words32(p + 32)) & 0x8080808080808080) != 0;
  if (GP == 1) return (i8x16.bitmask(vectors32(p)) | <i32>((words32(p + 32) & 0x8080808080808080) != 0)) != 0;
  return i8x16.bitmask(v128.or(vectors32(p), vectors32(p + 32))) != 0;
}

export function utf8_to_utf16le(src: usize, len: i32, dst: usize): i32 {
  if (len < 80 || len > 0x3fffffff) return decode(src, len, dst);
  const limit = u64(memory.size()) << 16;
  const srcEnd = u64(src) + u32(len);
  const dstEnd = u64(dst) + (u64(len) << 1);
  if (srcEnd > limit || dstEnd > limit || (srcEnd > dst && dstEnd > src)) return decode(src, len, dst);
  let pos = 0;
  while (len - pos >= 80) {
    const p = src + usize(pos);
    if (highBits(p)) break;
    const out = dst + (usize(pos) << 1);
    v128.store(out, v128.load8x8_u(p));
    v128.store(out, v128.load8x8_u(p, 8), 16);
    v128.store(out, v128.load8x8_u(p, 16), 32);
    v128.store(out, v128.load8x8_u(p, 24), 48);
    v128.store(out, v128.load8x8_u(p, 32), 64);
    v128.store(out, v128.load8x8_u(p, 40), 80);
    v128.store(out, v128.load8x8_u(p, 48), 96);
    v128.store(out, v128.load8x8_u(p, 56), 112);
    pos += 64;
  }
  const rest = decode(src + usize(pos), len - pos, dst + (usize(pos) << 1));
  return rest < 0 ? rest : pos + rest;
}
