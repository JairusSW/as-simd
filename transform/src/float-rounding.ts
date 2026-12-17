import b from "assemblyscript/binaryen";
import { readIntegerConversion } from "./int-float-compare.js";

type FloatOps = {
  width: 32 | 64;
  vector: boolean;
  rounding: readonly number[];
  neg: number;
  abs: number;
  integralBinary: readonly number[];
  splat?: number;
};

const families: FloatOps[] = [
  { width: 32, vector: true,
    rounding: [b.CeilVecF32x4, b.FloorVecF32x4, b.TruncVecF32x4, b.NearestVecF32x4],
    neg: b.NegVecF32x4, abs: b.AbsVecF32x4, splat: b.SplatVecF32x4,
    integralBinary: [b.AddVecF32x4, b.SubVecF32x4, b.MulVecF32x4, b.MinVecF32x4, b.MaxVecF32x4] },
  { width: 64, vector: true,
    rounding: [b.CeilVecF64x2, b.FloorVecF64x2, b.TruncVecF64x2, b.NearestVecF64x2],
    neg: b.NegVecF64x2, abs: b.AbsVecF64x2, splat: b.SplatVecF64x2,
    integralBinary: [b.AddVecF64x2, b.SubVecF64x2, b.MulVecF64x2, b.MinVecF64x2, b.MaxVecF64x2] },
  { width: 32, vector: false,
    rounding: [b.CeilFloat32, b.FloorFloat32, b.TruncFloat32, b.NearestFloat32],
    neg: b.NegFloat32, abs: b.AbsFloat32,
    integralBinary: [b.AddFloat32, b.SubFloat32, b.MulFloat32, b.MinFloat32, b.MaxFloat32] },
  { width: 64, vector: false,
    rounding: [b.CeilFloat64, b.FloorFloat64, b.TruncFloat64, b.NearestFloat64],
    neg: b.NegFloat64, abs: b.AbsFloat64,
    integralBinary: [b.AddFloat64, b.SubFloat64, b.MulFloat64, b.MinFloat64, b.MaxFloat64] },
];
const roundingOps = new Map(families.flatMap(ops => ops.rounding.map(op => [op, ops] as const)));

const lanes = new DataView(new ArrayBuffer(16));
function constantLanes(m: b.Module, node: b.ExpressionInfo, ops: FloatOps): number[] {
  if (node.id === b.GlobalGetId) {
    const global = b.getGlobalInfo(m.getGlobal((node as b.GlobalGetInfo).name));
    if (global.mutable || !global.init) return [];
    node = b.getExpressionInfo(global.init);
  }
  if (node.id === b.UnaryId && (node as b.UnaryInfo).op === ops.splat)
    node = b.getExpressionInfo((node as b.UnaryInfo).value);
  if (node.id !== b.ConstId) return [];
  const value = node as b.ConstInfo;
  if (ops.vector && Array.isArray(value.value)) {
    const bytes = new Uint8Array(lanes.buffer);
    bytes.set(value.value);
    return ops.width === 32 ? [0, 4, 8, 12].map(i => lanes.getFloat32(i, true)) :
      [lanes.getFloat64(0, true), lanes.getFloat64(8, true)];
  }
  return typeof value.value === "number" ? [value.value] : [];
}

function integral(m: b.Module, expr: number, ops: FloatOps, depth: number, comparison = false): boolean {
  if (depth === 0) return false;
  const node = b.getExpressionInfo(expr);
  if (comparison && node.id === b.LocalSetId && (node as b.LocalSetInfo).isTee)
    return integral(m, (node as b.LocalSetInfo).value, ops, depth - 1, comparison);
  if (node.id === b.UnaryId) {
    const { op, value } = node as b.UnaryInfo;
    if (ops.rounding.includes(op)) return true;
    if (comparison) {
      if (readIntegerConversion(expr, ops.width)?.vector === ops.vector) return true;
      if (op === ops.splat) {
        const scalar = families.find(family => family.width === ops.width && !family.vector)!;
        return integral(m, value, scalar, depth - 1, comparison);
      }
    }
    if (op === ops.neg || op === ops.abs) return integral(m, value, ops, depth - 1, comparison);
  }
  if (node.id === b.BinaryId) {
    const { op, left, right } = node as b.BinaryInfo;
    return ops.integralBinary.includes(op) && integral(m, left, ops, depth - 1, comparison) &&
      integral(m, right, ops, depth - 1, comparison);
  }
  const values = constantLanes(m, node, ops);
  return values.length !== 0 && values.every(value => Number.isInteger(value) || Math.abs(value) === Infinity);
}

/** Integer conversions can round an integer to a different integer. The
 * comparison only needs the converted float itself to be integral. */
export function integralFloatBound(m: b.Module, expr: number, width: 32 | 64, vector: boolean): boolean {
  return integral(m, expr, families.find(ops => ops.width === width && ops.vector === vector)!, 7, true);
}

/** A rounded operand and sums, differences, or products of such operands
 * stay integral at the original precision. Arithmetic NaNs are already quiet. */
export function eliminateFloatRounding(m: b.Module, expr: number): number {
  const { op, value } = b.getExpressionInfo(expr) as b.UnaryInfo;
  const ops = roundingOps.get(op);
  return ops && integral(m, value, ops, 7) ? value : expr;
}
