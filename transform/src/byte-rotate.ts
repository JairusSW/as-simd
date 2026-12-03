import b from "assemblyscript/binaryen";
import { integerConstantValue } from "./swar.js";

const shifts = new Map([
  [b.ShlVecI16x8, 16],
  [b.ShrUVecI16x8, -16],
  [b.ShlVecI32x4, 32],
  [b.ShrUVecI32x4, -32],
  [b.ShlVecI64x2, 64],
  [b.ShrUVecI64x2, -64],
]);

function byteRotation(expr: number) {
  if (b.getExpressionId(expr) !== b.BinaryId) return;
  const join = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (join.op !== b.OrVec128 && join.op !== b.XorVec128) return;
  if (
    b.getExpressionId(join.left) !== b.SIMDShiftId ||
    b.getExpressionId(join.right) !== b.SIMDShiftId
  )
    return;
  const a = b.getExpressionInfo(join.left) as b.SIMDShiftInfo;
  const c = b.getExpressionInfo(join.right) as b.SIMDShiftInfo;
  const direction = shifts.get(a.op);
  if (!direction || shifts.get(c.op) !== -direction) return;
  const width = Math.abs(direction);
  const first = integerConstantValue(a.shift, 32),
    second = integerConstantValue(c.shift, 32);
  if (first === null || second === null) return;
  const left = Number((direction > 0 ? first : second) & BigInt(width - 1));
  const right = Number((direction > 0 ? second : first) & BigInt(width - 1));
  if (left + right !== width || left % 8) return;
  const firstId = b.getExpressionId(a.vec);
  if (
    (firstId !== b.LocalGetId && firstId !== b.LocalSetId) ||
    b.getExpressionId(c.vec) !== b.LocalGetId
  )
    return;
  const value = b.getExpressionInfo(a.vec) as b.LocalGetInfo | b.LocalSetInfo;
  const reuse = b.getExpressionInfo(c.vec) as b.LocalGetInfo;
  if (
    (value.id === b.LocalSetId && !(value as b.LocalSetInfo).isTee) ||
    value.index !== reuse.index
  )
    return;
  const laneBytes = width / 8;
  const indices = Array.from(
    { length: 16 },
    (_, i) => (i & -laneBytes) + ((i - left / 8) & (laneBytes - 1)),
  );
  return { input: a.vec, reuse: c.vec, indices, width };
}

/** Combine complementary logical shifts into one byte permutation per lane. */
export function rotateBytes(m: b.Module, expr: number): number {
  const r = byteRotation(expr);
  return r
    ? m.i8x16.shuffle(
        m.copyExpression(r.input),
        m.copyExpression(r.reuse),
        r.indices,
      )
    : expr;
}

/** Compose byte permutations even when each stage saves its result to a local. */
export function composeByteRotations(
  m: b.Module,
  func: number,
  expr: number,
  swapHalfwords: boolean,
): number {
  const outer = byteRotation(expr);
  if (!outer) return 0;
  const stages = [outer];
  let base = outer.input;
  for (;;) {
    const tee = b.getExpressionInfo(base) as b.LocalSetInfo;
    if (tee.id !== b.LocalSetId || !tee.isTee) break;
    const inner = byteRotation(tee.value);
    if (!inner) break;
    stages.push(inner);
    base = inner.input;
  }
  if (stages.length === 1)
    return swapHalfwords && outer.width === 16
      ? m.i8x16.shuffle(
          m.copyExpression(base),
          m.copyExpression(outer.reuse),
          outer.indices,
        )
      : 0;
  const raw = b as unknown as {
    _BinaryenFunctionAddVar(f: number, t: number): number;
  };
  const saved = raw._BinaryenFunctionAddVar(func, b.v128);
  const read = () => m.local.get(saved, b.v128);
  const steps = [m.local.set(saved, m.copyExpression(base))];
  let map = Array.from({ length: 16 }, (_, i) => i);
  for (let i = stages.length - 1; i >= 0; i--) {
    map = stages[i].indices.map((index) => map[index]);
    const value = m.i8x16.shuffle(read(), read(), map);
    if (i === 0) steps.push(value);
    else {
      const tee = b.getExpressionInfo(stages[i - 1].input) as b.LocalSetInfo;
      steps.push(m.local.set(tee.index, value));
    }
  }
  return m.block(null, steps, b.v128);
}
