// Bias signed samples into unsigned order before computing both directions.
@inline
function plane<T>(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; i++) {
    const offset = i << 4;
    let x = v128.load(a + offset), y = v128.load(b + offset);
    if (isSigned<T>()) {
      const sign = sizeof<T>() == 1 ? i8x16.splat(-128) : i16x8.splat(-32768);
      x = v128.xor(x, sign);
      y = v128.xor(y, sign);
    }
    const xy = sizeof<T>() == 1 ? i8x16.sub_sat_u(x, y) : i16x8.sub_sat_u(x, y);
    const yx = sizeof<T>() == 1 ? i8x16.sub_sat_u(y, x) : i16x8.sub_sat_u(y, x);
    v128.store(dst + offset, v128.or(xy, yx));
  }
}

export function residualU8(dst: usize, a: usize, b: usize, blocks: usize): void { plane<u8>(dst, a, b, blocks); }
export function residualI8(dst: usize, a: usize, b: usize, blocks: usize): void { plane<i8>(dst, a, b, blocks); }
export function residualU16(dst: usize, a: usize, b: usize, blocks: usize): void { plane<u16>(dst, a, b, blocks); }
export function residualI16(dst: usize, a: usize, b: usize, blocks: usize): void { plane<i16>(dst, a, b, blocks); }
