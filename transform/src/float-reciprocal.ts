import b from "assemblyscript/binaryen";
import { exactBinaryExponent } from "./float-scale.js";
import { immutableConstantInput } from "./integer-splat.js";
import { ExpressionRewriter } from "./visitor.js";

function vectorDivision(op: number): boolean {
  return op === b.DivVecF32x4 || op === b.DivVecF64x2;
}

/** Resolve literals carried by inlined float helpers in candidate functions. */
export function exposeFloatInputs(module: b.Module, divisors: boolean, byteBlends: boolean): void {
  class ConstantInputs extends ExpressionRewriter {
    private readonly divisions = new Set<number>();
    private readonly literals = new Set<number>();
    private bytePacks = false;
    private rounds = false;

    runFunction(func: number): void {
      this.divisions.clear();
      this.literals.clear();
      this.bytePacks = false;
      this.rounds = false;
      super.runFunction(func);
      if (this.bytePacks && this.rounds) {
        this.module.runPassesOnFunction(func, ["precompute-propagate", "remove-unused-brs", "merge-blocks", "simplify-locals", "vacuum"]);
      } else if ([...this.divisions].some(index => this.literals.has(index))) {
        this.module.runPassesOnFunction(func, ["precompute-propagate", "simplify-locals", "vacuum"]);
      }
    }

    protected rewrite(expr: number): number {
      const info = b.getExpressionId(expr);
      if (info === b.BinaryId) {
        const division = b.getExpressionInfo(expr) as b.BinaryInfo;
        if (byteBlends) this.bytePacks ||= division.op === b.NarrowSVecI16x8ToVecI8x16 || division.op === b.NarrowUVecI16x8ToVecI8x16;
        if (divisors && vectorDivision(division.op) && b.getExpressionId(division.right) === b.LocalGetId) {
          this.divisions.add((b.getExpressionInfo(division.right) as b.LocalGetInfo).index);
        }
      } else if (byteBlends && info === b.UnaryId) {
        this.rounds ||= (b.getExpressionInfo(expr) as b.UnaryInfo).op === b.NearestVecF32x4;
      } else if (divisors && info === b.LocalSetId) {
        const write = b.getExpressionInfo(expr) as b.LocalSetInfo;
        if (b.getExpressionType(write.value) === b.v128) {
          const value = b.getExpressionInfo(immutableConstantInput(this.module, write.value));
          if (value.id === b.ConstId || (value.id === b.UnaryId &&
              b.getExpressionId((value as b.UnaryInfo).value) === b.ConstId)) {
            this.literals.add(write.index);
          }
        }
      }
      return expr;
    }
  }
  new ConstantInputs(module).run();
}

/** A finite reciprocal of a binary power is exact, even when subnormal. */
function reciprocal(divisor: number, f32: boolean): number | undefined {
  if (exactBinaryExponent(Math.abs(divisor)) === undefined) return;
  const inverse = 1 / divisor;
  if (!Number.isFinite(inverse) || inverse === 0 || (f32 && Math.fround(inverse) !== inverse)) return;
  return inverse;
}

/** Replace each lane's divisor only when a single multiply rounds the same exact result. */
export function lowerExactVectorReciprocal(m: b.Module, expr: number): number {
  const division = b.getExpressionInfo(expr) as b.BinaryInfo;
  const f32 = division.op === b.DivVecF32x4;
  if (!vectorDivision(division.op)) return expr;
  const divisor = b.getExpressionInfo(immutableConstantInput(m, division.right));
  const vector = f32 ? m.f32x4 : m.f64x2;
  if (divisor.id === b.UnaryId) {
    const splat = divisor as b.UnaryInfo;
    if (splat.op !== (f32 ? b.SplatVecF32x4 : b.SplatVecF64x2)) return expr;
    const lane = b.getExpressionInfo(immutableConstantInput(m, splat.value)) as b.ConstInfo;
    if (lane.id !== b.ConstId || typeof lane.value !== "number") return expr;
    const inverse = reciprocal(lane.value, f32);
    return inverse === undefined ? expr :
      vector.mul(division.left, vector.splat(f32 ? m.f32.const(inverse) : m.f64.const(inverse)));
  }
  if (divisor.id !== b.ConstId) return expr;
  const bytes = (divisor as b.ConstInfo).value;
  if (!Array.isArray(bytes) || bytes.length !== 16) return expr;
  const output = Uint8Array.from(bytes);
  const view = new DataView(output.buffer);
  const laneBytes = f32 ? 4 : 8;
  for (let offset = 0; offset < 16; offset += laneBytes) {
    const inverse = reciprocal(f32 ? view.getFloat32(offset, true) : view.getFloat64(offset, true), f32);
    if (inverse === undefined) return expr;
    if (f32) view.setFloat32(offset, inverse, true);
    else view.setFloat64(offset, inverse, true);
  }
  return vector.mul(division.left, m.v128.const(Array.from(output)));
}
