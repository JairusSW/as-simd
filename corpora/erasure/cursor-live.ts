// Publish the final locals as well as both output streams.
export function live(dst: usize, mid: usize, p: usize, q: usize, blocks: u32): u32 {
  let src = p;
  let remaining = blocks;
  let temporary = mid;
  let value = i32x4.splat(0);
  while (remaining--) {
    value = v128.xor(v128.load(src), v128.load(q));
    v128.store(temporary, value);
    temporary += 16;
    src += 16;
    q += 16;
  }
  temporary = mid;
  while (blocks--) {
    v128.store(dst, v128.xor(v128.load(p), v128.load(temporary)));
    temporary += 16;
    p += 16;
    dst += 16;
  }
  const cursors = src ^ (q * 3) ^ (dst * 5) ^ (temporary * 7) ^ (p * 11);
  return u32(cursors) ^ (remaining * 13) ^ (blocks * 17) ^ u32(i32x4.extract_lane(value, 0));
}
