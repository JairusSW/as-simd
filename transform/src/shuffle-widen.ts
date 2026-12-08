import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { vectorLoopExpressions } from "./loop-constants.js";
import { ExpressionRewriter } from "./visitor.js";

function zeroVector(m: b.Module, expr: number): boolean {
  return integerSplat(m, expr, 32) === 0 ||
    integerSplat(m, expr, 16) === 0 ||
    integerSplat(m, expr, 8) === 0;
}

// Ordinary locals begin at zero. A nonparameter vector stays zero if every
// write is a literal zero, even when the writes occur on different branches.
class ZeroLocals extends ExpressionRewriter {
  private invalid = new Set<number>();
  private complete = true;

  find(func: number): Set<number> {
    const { params, vars, body } = b.getFunctionInfo(func);
    this.visit(body);
    if (!this.complete) return new Set();
    const first = b.expandType(params).length;
    return new Set(vars.flatMap((type, i) =>
      type === b.v128 && !this.invalid.has(first + i) ? [first + i] : []));
  }

  protected visit(expr: number): number {
    if (!expr || !this.complete) return expr;
    try {
      this.complete = vectorLoopExpressions.has(b.getExpressionInfo(expr).id);
    } catch {
      this.complete = false;
    }
    if (!this.complete) {
      return expr;
    }
    return super.visit(expr);
  }

  protected rewrite(expr: number): number {
    if (b.getExpressionId(expr) === b.LocalSetId) {
      const write = b.getExpressionInfo(expr) as b.LocalSetInfo;
      if (b.getExpressionType(write.value) === b.v128 && !zeroVector(this.module, write.value))
        this.invalid.add(write.index);
    }
    return expr;
  }
}

/** Canonicalize an interleave with zeros to a lane-widening instruction. */
export class ShuffleWidener extends ExpressionRewriter {
  rewrites = 0;
  private readonly zeros = new Map<number, Set<number>>();

  protected rewrite(expr: number): number {
    if (b.getExpressionId(expr) !== b.SIMDShuffleId) return expr;
    const m = this.module;
    const { left, right, mask } = b.getExpressionInfo(expr) as b.SIMDShuffleInfo;
    const inputBase = mask[0] & 16;
    const first = mask[0] - inputBase;
    if (first !== 0 && first !== 8) return expr;
    const width = [1, 2, 4].find(width => mask.every((index, byte) => {
      const laneByte = byte % (width * 2);
      return laneByte < width
        ? index === mask[0] + Math.floor(byte / (width * 2)) * width + laneByte
        : (index & 16) !== inputBase;
    }));
    if (width === undefined) return expr;

    const input = inputBase ? right : left;
    const zero = inputBase ? left : right;
    let keepWrite = false;
    const value = b.getExpressionInfo(zero);
    if (value.id === b.LocalGetId) {
      let slots = this.zeros.get(this.currentFunction);
      if (!slots) {
        slots = new ZeroLocals(m).find(this.currentFunction);
        this.zeros.set(this.currentFunction, slots);
      }
      if (!slots.has((value as b.LocalGetInfo).index)) return expr;
    } else if (value.id === b.LocalSetId) {
      const write = value as b.LocalSetInfo;
      if (!write.isTee || !zeroVector(m, write.value)) return expr;
      if (!inputBase && (b.getExpressionId(input) !== b.LocalGetId ||
          (b.getExpressionInfo(input) as b.LocalGetInfo).index === write.index)) return expr;
      keepWrite = true;
    } else if (!zeroVector(m, zero)) return expr;

    const extended = width === 1
      ? (first ? m.i16x8.extend_high_i8x16_u(input) : m.i16x8.extend_low_i8x16_u(input))
      : width === 2
        ? (first ? m.i32x4.extend_high_i16x8_u(input) : m.i32x4.extend_low_i16x8_u(input))
        : (first ? m.i64x2.extend_high_i32x4_u(input) : m.i64x2.extend_low_i32x4_u(input));
    this.rewrites++;
    return keepWrite ? m.block(null, [m.drop(zero), extended], b.v128) : extended;
  }
}
