@inline
function magnitude<T>(dst: usize, src: usize, blocks: u32): void {
  while (blocks--) {
    const x = v128.load(src);
    const sign = v128.shr<T>(x, sizeof<T>() * 8 - 1);
    const value = HAND ? v128.abs<T>(x) : v128.sub<T>(v128.xor(x, sign), sign);
    v128.store(dst, value);
    src += 16;
    dst += 16;
  }
}
export function gradients(dst: usize, src: usize, blocks: u32): void { magnitude<i8>(dst, src, blocks); }
export function pcm(dst: usize, src: usize, blocks: u32): void { magnitude<i16>(dst, src, blocks); }
export function coefficients(dst: usize, src: usize, blocks: u32): void { magnitude<i32>(dst, src, blocks); }
export function wideCoefficients(dst: usize, src: usize, blocks: u32): void { magnitude<i64>(dst, src, blocks); }
