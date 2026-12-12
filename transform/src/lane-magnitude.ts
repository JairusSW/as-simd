import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";

const raw = b as unknown as {
  _BinaryenStoreSetValue(expr: number, value: number): void;
  _BinaryenLocalSetSetValue(expr: number, value: number): void;
  _BinaryenBlockSetChildAt(expr: number, index: number, value: number): void;
};
const lanes = [
  { width: 8, shift: b.ShrSVecI8x16, lt: b.LtSVecI8x16, gt: b.GtSVecI8x16, sub: b.SubVecI8x16, add: b.AddVecI8x16 },
  { width: 16, shift: b.ShrSVecI16x8, lt: b.LtSVecI16x8, gt: b.GtSVecI16x8, sub: b.SubVecI16x8, add: b.AddVecI16x8 },
  { width: 32, shift: b.ShrSVecI32x4, lt: b.LtSVecI32x4, gt: b.GtSVecI32x4, sub: b.SubVecI32x4, add: b.AddVecI32x4 },
  { width: 64, shift: b.ShrSVecI64x2, lt: b.LtSVecI64x2, gt: b.GtSVecI64x2, sub: b.SubVecI64x2, add: b.AddVecI64x2 },
] as const;
type Lanes = typeof lanes[number];

function shiftCount(expr: number, depth = 0): number | undefined {
  const n = b.getExpressionInfo(expr);
  if (n.id === b.ConstId) return (n as b.ConstInfo).value as number;
  if (depth >= 4 || n.id !== b.BinaryId) return;
  const { op, left, right } = n as b.BinaryInfo;
  const a = shiftCount(left, depth + 1),
    c = shiftCount(right, depth + 1);
  if (a === undefined || c === undefined) return;
  if (op === b.MulInt32) return Math.imul(a, c);
  if (op === b.SubInt32) return (a - c) | 0;
  if (op === b.AddInt32) return (a + c) | 0;
  return undefined;
}

function reads(expr: number, index: number): boolean {
  const n = b.getExpressionInfo(expr) as b.LocalGetInfo;
  return n.id === b.LocalGetId && n.index === index;
}

function isSplat(m: b.Module, expr: number, width: Lanes["width"], value: 0 | 1): boolean {
  if (width !== 64) return integerSplat(m, expr, width) === value;
  const node = b.getExpressionInfo(expr);
  if (node.id === b.ConstId) {
    const bytes = (node as b.ConstInfo).value;
    return Array.isArray(bytes) && bytes.every((byte, i) => byte === (i % 8 ? 0 : value));
  }
  if (node.id !== b.UnaryId || (node as b.UnaryInfo).op !== b.SplatVecI64x2) return false;
  const scalar = b.getExpressionInfo((node as b.UnaryInfo).value) as b.ConstInfo;
  // The Binaryen wrapper returns bigint for i64 constants.
  return scalar.id === b.ConstId && scalar.type === b.i64 &&
    (scalar.value as unknown) === BigInt(value);
}

function signMask(m: b.Module, expr: number): { shape: Lanes; source: number } | undefined {
  const info = b.getExpressionInfo(expr);
  if (info.id === b.SIMDShiftId) {
    const shift = info as b.SIMDShiftInfo;
    const shape = lanes.find(lane => lane.shift === shift.op);
    if (!shape) return;
    const count = shiftCount(shift.shift);
    if (count !== undefined && (count & (shape.width - 1)) === shape.width - 1)
      return { shape, source: shift.vec };
  }
  if (info.id === b.BinaryId) {
    const { op, left, right } = info as b.BinaryInfo;
    const shape = lanes.find(lane => lane.lt === op || lane.gt === op);
    if (!shape) return;
    const [source, zero] = op === shape.lt ? [left, right] : [right, left];
    if (isSplat(m, zero, shape.width, 0)) return { shape, source };
  }
  return undefined;
}

function readsPair(expr: number, op: number, a: number, c: number): boolean {
  const pair = b.getExpressionInfo(expr) as b.BinaryInfo;
  return pair.id === b.BinaryId && pair.op === op &&
    ((reads(pair.left, a) && reads(pair.right, c)) || (reads(pair.left, c) && reads(pair.right, a)));
}

function capturedInput(source: number, sign: number): number | undefined {
  const input = b.getExpressionInfo(source) as b.LocalSetInfo;
  return (input.id === b.LocalGetId || (input.id === b.LocalSetId && input.isTee)) && input.index !== sign
    ? input.index : undefined;
}

function absolute(m: b.Module, width: Lanes["width"], input: number): number {
  const lane = width === 8 ? m.i8x16 : width === 16 ? m.i16x8 : width === 32 ? m.i32x4 : m.i64x2;
  return lane.abs(m.local.get(input, b.v128));
}

/** The correction may evaluate the sign definition in the first operand. */
export function fuseInlineLaneMagnitude(m: b.Module, expr: number): number {
  if (b.getExpressionType(expr) !== b.v128) return expr;
  const outer = b.getExpressionInfo(expr) as b.BinaryInfo;
  const width = lanes.find(lane => lane.add === outer.op)?.width;
  if (width === undefined || b.getExpressionId(outer.left) !== b.BinaryId) return expr;
  const mask = b.getExpressionInfo(outer.left) as b.BinaryInfo;
  if (mask.op !== b.AndVec128) return expr;
  let tee = mask.left;
  let one = mask.right;
  if (b.getExpressionId(mask.right) === b.LocalSetId) {
    tee = mask.right;
    one = mask.left;
  }
  if (b.getExpressionId(tee) !== b.LocalSetId || !isSplat(m, one, width, 1)) return expr;
  const { index, value, isTee } = b.getExpressionInfo(tee) as b.LocalSetInfo;
  if (!isTee) return expr;
  const sign = signMask(m, value);
  if (!sign || sign.shape.width !== width) return expr;
  const input = capturedInput(sign.source, index);
  if (input === undefined || !readsPair(outer.right, b.XorVec128, input, index)) return expr;
  // Keep the tee in the original operand position relative to its caller,
  // so a trapping load or a live local write still happens exactly once.
  return m.block(null, [m.drop(tee), absolute(m, width, input)], b.v128);
}

function magnitude(m: b.Module, { width, add, sub }: Lanes, expr: number, input: number, sign: number): boolean {
  const outer = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (outer.id !== b.BinaryId) return false;
  if (outer.op === sub)
    return reads(outer.right, sign) && readsPair(outer.left, b.XorVec128, input, sign);
  if (outer.op === b.XorVec128)
    return (reads(outer.right, sign) && readsPair(outer.left, add, input, sign)) ||
      (reads(outer.left, sign) && readsPair(outer.right, add, input, sign));
  if (outer.op !== add) return false;
  const correction = (expr: number) => {
    const mask = b.getExpressionInfo(expr) as b.BinaryInfo;
    return mask.id === b.BinaryId && mask.op === b.AndVec128 &&
      ((reads(mask.left, sign) && isSplat(m, mask.right, width, 1)) ||
        (reads(mask.right, sign) && isSplat(m, mask.left, width, 1)));
  };
  return (readsPair(outer.left, b.XorVec128, input, sign) && correction(outer.right)) ||
    (readsPair(outer.right, b.XorVec128, input, sign) && correction(outer.left));
}

// A full sign mask is zero or all ones. Both subtracting it and
// adding its low bit correct the complemented negative lane.
export function fuseLaneMagnitude(m: b.Module, expr: number): boolean {
  const { children } = b.getExpressionInfo(expr) as b.BlockInfo;
  let changed = false;
  for (let i = 1; i < children.length; ++i) {
    const save = b.getExpressionInfo(children[i - 1]) as b.LocalSetInfo;
    if (save.id !== b.LocalSetId || save.isTee) continue;
    const sign = signMask(m, save.value);
    if (!sign) continue;
    const { shape, source } = sign;
    const input = capturedInput(source, save.index);
    if (input === undefined) continue;
    const next = b.getExpressionInfo(children[i]);
    let value = children[i];
    if (next.id === b.StoreId) {
      const store = next as b.StoreInfo;
      // Evaluating the address must preserve both local values.
      if (
        ![b.LocalGetId, b.ConstId, b.GlobalGetId].includes(
          b.getExpressionId(store.ptr),
        )
      )
        continue;
      value = store.value;
    } else if (next.id === b.LocalSetId) value = (next as b.LocalSetInfo).value;
    if (!magnitude(m, shape, value, input, save.index)) continue;
    const result = absolute(m, shape.width, input);
    // Leave the sign definition in place for other users and side effects.
    if (next.id === b.StoreId) raw._BinaryenStoreSetValue(children[i], result);
    else if (next.id === b.LocalSetId)
      raw._BinaryenLocalSetSetValue(children[i], result);
    else raw._BinaryenBlockSetChildAt(expr, i, result);
    changed = true;
  }
  return changed;
}
