// Produce an unsigned residual plane from signed or unsigned samples.
@inline
function residual<T>(x: v128, y: v128): v128 {
  if (HAND) return v128.sub<T>(v128.max<T>(x, y), v128.min<T>(x, y));
  const xl = v128.extend_low<T>(x), yl = v128.extend_low<T>(y);
  const xh = v128.extend_high<T>(x), yh = v128.extend_high<T>(y);
  if (sizeof<T>() == 1) {
    return i8x16.narrow_i16x8_u(i16x8.abs(i16x8.sub(xl, yl)), i16x8.abs(i16x8.sub(xh, yh)));
  }
  return i16x8.narrow_i32x4_u(i32x4.abs(i32x4.sub(xl, yl)), i32x4.abs(i32x4.sub(xh, yh)));
}

@inline
function plane<T>(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; i++) {
    const offset = i << 4;
    v128.store(dst + offset, residual<T>(v128.load(a + offset), v128.load(b + offset)));
  }
}

export function residualU8(dst: usize, a: usize, b: usize, blocks: usize): void { plane<u8>(dst, a, b, blocks); }
export function residualI8(dst: usize, a: usize, b: usize, blocks: usize): void { plane<i8>(dst, a, b, blocks); }
export function residualU16(dst: usize, a: usize, b: usize, blocks: usize): void { plane<u16>(dst, a, b, blocks); }
export function residualI16(dst: usize, a: usize, b: usize, blocks: usize): void { plane<i16>(dst, a, b, blocks); }
