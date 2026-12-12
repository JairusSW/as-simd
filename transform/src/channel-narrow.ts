import b from "assemblyscript/binaryen";

function unpackBytes(expr: number, start: number): b.SIMDShuffleInfo | undefined {
  if (b.getExpressionId(expr) !== b.SIMDShuffleId) return;
  const shuffle = b.getExpressionInfo(expr) as b.SIMDShuffleInfo;
  return shuffle.mask.every((lane, i) => lane === i * 2 + start) ? shuffle : undefined;
}

/** Pack byte 0 or 3 of each 32-bit pixel across four vectors. */
export function narrowQuadChannel(m: b.Module, expr: number): number {
  const mask = (b.getExpressionInfo(expr) as b.SIMDShuffleInfo).mask;
  const start = mask[0];
  if (start !== 0 && start !== 1) return expr;
  const outer = unpackBytes(expr, start);
  if (!outer) return expr;
  const first = unpackBytes(outer.left, start);
  const second = unpackBytes(outer.right, start);
  if (!first || !second) return expr;
  // Each input stays in its original evaluation position and is used once.
  const channel = (input: number) => start === 0
    ? m.v128.and(input, m.i32x4.splat(m.i32.const(255)))
    : m.i32x4.shr_u(input, m.i32.const(24));
  return m.i8x16.narrow_i16x8_u(
    m.i16x8.narrow_i32x4_u(channel(first.left), channel(first.right)),
    m.i16x8.narrow_i32x4_u(channel(second.left), channel(second.right)),
  );
}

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
