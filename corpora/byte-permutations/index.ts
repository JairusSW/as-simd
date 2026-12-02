// Reverse a four-pixel scanline fragment while converting BGRA to RGBA.
@inline
function pixels(x: v128): v128 {
  if (HAND == 2) return i8x16.shuffle(x, i8x16.splat(0), 14,13,12,15, 10,9,8,11, 6,5,4,7, 2,1,0,3);
  if (HAND) return i8x16.swizzle(x, i8x16(14,13,12,15, 10,9,8,11, 6,5,4,7, 2,1,0,3));
  const rgba = i8x16.swizzle(x, i8x16(2,1,0,3, 6,5,4,7, 10,9,8,11, 14,13,12,15));
  return i8x16.swizzle(rgba, i8x16(12,13,14,15, 8,9,10,11, 4,5,6,7, 0,1,2,3));
}

// Convert four network-order 24-bit fields to little-endian zero-extended u32s.
@inline
function fields(x: v128): v128 {
  if (HAND == 2) return i8x16.shuffle(x, i8x16.splat(0), 2,1,0,16, 5,4,3,16, 8,7,6,16, 11,10,9,16);
  if (HAND) return i8x16.swizzle(x, i8x16(2,1,0,-1, 5,4,3,-1, 8,7,6,-1, 11,10,9,-1));
  const expanded = i8x16.swizzle(x, i8x16(-1,0,1,2, -1,3,4,5, -1,6,7,8, -1,9,10,11));
  return i8x16.swizzle(expanded, i8x16(3,2,1,0, 7,6,5,4, 11,10,9,8, 15,14,13,12));
}

export function mirrorRGBA(dst: usize, src: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset = i << 4;
    v128.store(dst + offset, pixels(v128.load(src + offset)));
  }
}
export function unpack24(dst: usize, src: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset = i << 4;
    v128.store(dst + offset, fields(v128.load(src + offset)));
  }
}
