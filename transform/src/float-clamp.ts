import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";

const lane = new DataView(new ArrayBuffer(4));

function floatSplatBits(m: b.Module, expr: number): number | undefined {
  const bits = integerSplat(m, expr, 32);
  if (bits !== undefined) return bits;
  const splat = b.getExpressionInfo(expr) as b.UnaryInfo;
  if (splat.id !== b.UnaryId || splat.op !== b.SplatVecF32x4) return;
  const value = b.getExpressionInfo(splat.value) as b.ConstInfo;
  if (value.id !== b.ConstId || value.type !== b.f32) return;
  lane.setFloat32(0, value.value as number, true);
  return lane.getUint32(0, true);
}

function withBound(m: b.Module, value: b.BinaryInfo, valid: (bits: number) => boolean) {
  const right = floatSplatBits(m, value.right);
  if (right !== undefined && valid(right)) return { input: value.left, bound: value.right };
  const left = floatSplatBits(m, value.left);
  return left !== undefined && valid(left) ? { input: value.right, bound: value.left } : undefined;
}

/** Select cheaper min/max instructions for a constant clamp to a nonnegative range. */
export function lowerFloatClamp(m: b.Module, expr: number): number {
  const min = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (min.id !== b.BinaryId || min.op !== b.MinVecF32x4) return expr;
  const upper = withBound(m, min, bits => bits > 0 && bits <= 0x7f800000);
  if (!upper) return expr;
  const max = b.getExpressionInfo(upper.input) as b.BinaryInfo;
  if (max.id !== b.BinaryId || max.op !== b.MaxVecF32x4) return expr;
  const lower = withBound(m, max, bits => bits === 0);
  if (!lower) return expr;

  // With the value first, both pseudo operations keep a NaN. Adding +0
  // quiets signaling NaNs and converts -0 to +0, as strict max with +0 does.
  const result = m.f32x4.pmin(m.f32x4.pmax(lower.input, lower.bound), upper.bound);
  const input = b.getExpressionInfo(lower.input) as b.BinaryInfo;
  if (input.id === b.BinaryId && input.op === b.AddVecF32x4 &&
      withBound(m, input, bits => (bits & 0x7fffffff) > 0 && (bits & 0x7fffffff) < 0x7f800000)) {
    // Addition quiets NaNs and cannot produce -0 with a nonzero constant.
    return result;
  }
  return m.f32x4.add(result, m.v128.const(new Array(16).fill(0)));
}
