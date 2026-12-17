// Extract the rounded steps within a binary16-sized grid. The grid's
// encoded exponent has zero low bits, including all bits the mask keeps.
export function roundedSteps(dst: usize, src: usize, blocks: i32): void {
  const signless = i32x4.splat(0x7fffffff);
  const cap = i32x4.splat(0x47800000);
  const first = i32x4.splat(0x38800000);
  const exponentMask = i32x4.splat(0x7f800000);
  const gridBias = i32x4.splat(13 << 23);
  const stepMask = i32x4.splat(4095);
  while (blocks-- > 0) {
    const magnitude = i32x4.min_u(v128.and(v128.load(src), signless), cap);
    const exponent = v128.and(i32x4.max_u(magnitude, first), exponentMask);
    let grid: v128;
    const sum = f32x4.add(magnitude, grid = i32x4.add(exponent, gridBias));
    v128.store(dst, v128.and(i32x4.sub(sum, grid), stepMask));
    src += 16;
    dst += 16;
  }
}
