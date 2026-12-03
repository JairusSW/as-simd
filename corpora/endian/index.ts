// Endian conversion for 16-bit PCM, 32-bit raster samples and 64-bit words.
@inline function swap16(x: v128): v128 {
  if (HAND == 2) return i8x16.swizzle(x,i8x16(1,0,3,2,5,4,7,6,9,8,11,10,13,12,15,14));
  if (HAND) return i8x16.shuffle(x,x,1,0,3,2,5,4,7,6,9,8,11,10,13,12,15,14);
  return v128.or(i16x8.shl(x, 8), i16x8.shr_u(x, 8));
}
@inline function swap32(x: v128): v128 {
  if (HAND == 2) return i8x16.swizzle(x,i8x16(3,2,1,0,7,6,5,4,11,10,9,8,15,14,13,12));
  if (HAND) return i8x16.shuffle(x,x,3,2,1,0,7,6,5,4,11,10,9,8,15,14,13,12);
  const y = swap16(x);
  return v128.or(i32x4.shl(y, 16), i32x4.shr_u(y, 16));
}
@inline function swap64(x: v128): v128 {
  if (HAND == 2) return i8x16.swizzle(x,i8x16(7,6,5,4,3,2,1,0,15,14,13,12,11,10,9,8));
  if (HAND) return i8x16.shuffle(x,x,7,6,5,4,3,2,1,0,15,14,13,12,11,10,9,8);
  const y = swap32(x);
  return v128.or(i64x2.shl(y, 32), i64x2.shr_u(y, 32));
}
export function pcm16(dst: usize, p: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, swap16(v128.load(p)));
    p += 16; dst += 16;
  }
}
export function raster32(dst: usize, p: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, swap32(v128.load(p)));
    p += 16; dst += 16;
  }
}
export function words64(dst: usize, p: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(dst, swap64(v128.load(p)));
    p += 16; dst += 16;
  }
}
