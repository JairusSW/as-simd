import b from "assemblyscript/binaryen";

/** Pack the even or odd half of each wider lane without saturation. */
export function narrowChannelShuffle(m: b.Module, expr: number): number {
  const shuffle = b.getExpressionInfo(expr) as b.SIMDShuffleInfo;
  const { mask, left, right } = shuffle;
  for (const bytes of [1, 2]) {
    const start = mask[0];
    if ((start !== 0 && start !== bytes) ||
        !mask.every((lane, index) => lane === start + (index - index % bytes) * 2 + index % bytes))
      continue;
    const low = start === 0
      ? m.v128.const(Array.from({ length: 16 }, (_, i) => i % (2 * bytes) < bytes ? 255 : 0)) : 0;
    const trim = (input: number) => {
      if (start === 0) return m.v128.and(input, m.copyExpression(low));
      return bytes === 1 ? m.i16x8.shr_u(input, m.i32.const(8)) :
        m.i32x4.shr_u(input, m.i32.const(16));
    };
    return bytes === 1 ? m.i8x16.narrow_i16x8_u(trim(left), trim(right)) :
      m.i16x8.narrow_i32x4_u(trim(left), trim(right));
  }
  return expr;
}
