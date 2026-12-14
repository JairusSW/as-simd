import { simdTarget } from "./target.js";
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

// V8 on x64 expands fixed 32/64-bit endian shuffles to word shifts and OR.
// The equivalent in-range swizzle selects the byte shuffle instruction.
export function preferReverseSwizzle(): boolean {
  const override = process.env["AS_SIMD_REVERSE_SWIZZLE"];
  if (override !== undefined) return override === "1";
  return simdTarget() === "x64" && process.env["AS_SIMD_ENGINE"] === "v8";
}
export function reverseWordMask(mask: readonly number[]): boolean {
  const last = mask[0];
  return (last === 3 || last === 7) && mask.every((v, i) => v === (i ^ last));
}
export function selectReverseSwizzle(m: b.Module, expr: number): number {
  const shuffle = b.getExpressionInfo(expr) as b.SIMDShuffleInfo;
  if (!reverseWordMask(shuffle.mask)) return expr;
  // The second operand is evaluated even though no result byte reads it.
  const kind = b.getExpressionId(shuffle.right);
  if (kind !== b.LocalGetId && kind !== b.ConstId) return expr;
  return m.i8x16.swizzle(shuffle.left, m.v128.const(shuffle.mask));
}

export function preferOneInputSwizzle(): boolean {
  const setting = process.env["AS_SIMD_ONE_INPUT_SWIZZLE"];
  return setting === undefined ? simdTarget() === "arm64" && process.env["AS_SIMD_ENGINE"] === "wago" : setting === "1";
}

export function hasDedicatedShuffle(indices: readonly number[]): boolean {
  const start = indices[0];
  // Keep contiguous EXT and the backend's dedicated i32 rotate sequences.
  return indices.every((i, lane) => i === ((lane + start) & 15)) ||
    ((start === 1 || start === 2) && indices.every((i, lane) => i === ((lane & ~3) | ((lane + start) & 3))));
}

function oneInputByteShuffle({ mask, left, right }: b.SIMDShuffleInfo) {
  const a = b.getExpressionInfo(left);
  const c = b.getExpressionInfo(right);
  const inert = (n: b.ExpressionInfo) => n.id === b.ConstId || n.id === b.LocalGetId;
  const duplicate = c.id === b.LocalGetId && (a.id === b.LocalGetId || a.id === b.LocalSetId && (a as b.LocalSetInfo).isTee) &&
    (a as b.LocalGetInfo | b.LocalSetInfo).index === (c as b.LocalGetInfo).index;
  let input: number;
  if (duplicate || (inert(c) && mask.every(i => i < 16))) input = left;
  else if (inert(a) && mask.every(i => i >= 16)) input = right;
  else return;
  return { input, indices: mask.map(i => i & 15) };
}

/** Select one table lookup for a shuffle that only needs one input. */
export function selectOneInputSwizzle(m: b.Module, expr: number): number {
  const match = oneInputByteShuffle(b.getExpressionInfo(expr) as b.SIMDShuffleInfo);
  if (!match) return expr;
  const { input, indices } = match;
  if (hasDedicatedShuffle(indices)) return expr;
  return m.i8x16.swizzle(input, m.v128.const(indices));
}

/** Match two independent byte rotations without dropping operand effects. */
export function matchWordByteRotate(expr: b.ExpressionInfo) {
  const match = expr.id === b.SIMDShuffleId ? oneInputByteShuffle(expr as b.SIMDShuffleInfo)
    : constantByteSwizzle(expr);
  if (!match) return;
  const { input, indices } = match;
  const low = indices[0] & 7, high = indices[8] & 7;
  if (!low && !high) return;
  if (!indices.every((byte, i) => byte === ((i & 8) | ((i + (i < 8 ? low : high)) & 7)))) return;
  return { input, distances: [8 * low, 8 * high] as const };
}

function constantByteSwizzle(expr: b.ExpressionInfo) {
  const op = expr as b.BinaryInfo;
  if (op.id !== b.BinaryId || op.op !== b.SwizzleVecI8x16) return;
  const mask = b.getExpressionInfo(op.right) as b.ConstInfo;
  if (mask.id !== b.ConstId) return;
  return { input: op.left, indices: mask.value as number[] };
}

/** A one-byte rotation within 32-bit lanes can use the vector shift ports. */
export function selectRotate8Shifts(m: b.Module, expr: number, func: number): number {
  const { mask, left, right } = b.getExpressionInfo(expr) as b.SIMDShuffleInfo;
  const bytes = mask[0];
  if ((bytes !== 1 && bytes !== 3) ||
      !mask.every((byte, i) => byte === ((i & ~3) | ((i + bytes) & 3)))) return expr;
  // The second shuffle input contributes no bytes. Its evaluation must be inert.
  const secondId = b.getExpressionId(right);
  if (secondId !== b.LocalGetId && secondId !== b.ConstId) return expr;

  const value = b.getExpressionInfo(left);
  let first = left;
  let saved: number;
  if (value.id === b.LocalGetId || (value.id === b.LocalSetId && (value as b.LocalSetInfo).isTee)) {
    saved = (value as b.LocalGetInfo | b.LocalSetInfo).index;
  } else {
    const raw = b as unknown as { _BinaryenFunctionAddVar(f: number, t: number): number };
    saved = raw._BinaryenFunctionAddVar(func, b.v128);
    first = m.local.tee(saved, left, b.v128);
  }
  return m.v128.or(
    m.i32x4.shr_u(first, m.i32.const(8 * bytes)),
    m.i32x4.shl(m.local.get(saved, b.v128), m.i32.const(32 - 8 * bytes)),
  );
}
