import { nibble as classify } from "./hex-digit";

export function validateHex4(dst: usize, src: usize, other: usize, blocks: usize): u32 {
  let invalid: u32 = 0;
  for (let i: usize = 0; i < blocks * 2; ++i, src += 8) {
    if ((classify(load<u16>(src)) | classify(load<u16>(src, 2)) |
        classify(load<u16>(src, 4)) | classify(load<u16>(src, 6))) < 0) ++invalid;
  }
  return invalid;
}

@inline function decode(src: usize): i32 {
  const a = classify(load<u16>(src));
  const b = classify(load<u16>(src, 2));
  const c = classify(load<u16>(src, 4));
  const d = classify(load<u16>(src, 6));
  if ((a | b | c | d) < 0) return -1;
  return (a << 12) | (b << 8) | (c << 4) | d;
}

export function decodeHex4(dst: usize, src: usize, other: usize, blocks: usize): i32 {
  for (let i: usize = 0; i < blocks * 2; ++i, src += 8, dst += 2) {
    const word = decode(src);
    if (word < 0) return -1;
    store<u16>(dst, u16(word));
  }
  return i32(blocks);
}
