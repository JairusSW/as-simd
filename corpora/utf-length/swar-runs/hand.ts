import { utf16_length_from_utf8 as fromUtf8, utf8_length_from_utf16 as fromUtf16 } from "./length";

@inline function anyBits(p: usize): u64 {
  const low = (load<u64>(p) | load<u64>(p, 8)) | (load<u64>(p, 16) | load<u64>(p, 24));
  const high = (load<u64>(p, 32) | load<u64>(p, 40)) | (load<u64>(p, 48) | load<u64>(p, 56));
  return low | high;
}

@inline function readable(src: usize, bytes: u64): bool {
  return !ASC_FEATURE_THREADS && u64(src) + bytes <= u64(memory.size()) << 16;
}

export function utf16_length_from_utf8(src: usize, len: i32): i32 {
  if (len < 64 || !readable(src, u64(len))) return fromUtf8(src, len);
  let consumed = 0;
  while (len - consumed >= 64 && !(anyBits(src + usize(consumed)) & 0x8080808080808080)) consumed += 64;
  return consumed + fromUtf8(src + usize(consumed), len - consumed);
}

export function utf8_length_from_utf16(src: usize, len: i32): i32 {
  if (len < 32 || !readable(src, u64(len) << 1)) return fromUtf16(src, len);
  let consumed = 0;
  while (len - consumed >= 32 && !(anyBits(src + (usize(consumed) << 1)) & 0xff80ff80ff80ff80)) consumed += 32;
  if (consumed === len) return len;
  const remainder = fromUtf16(src + (usize(consumed) << 1), len - consumed);
  return remainder ? consumed + remainder : 0;
}
