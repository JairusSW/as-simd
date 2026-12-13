import b from "assemblyscript/binaryen";
import { binary } from "./byte-loop.js";
import { integerConstantValue } from "./swar.js";
import { ExpressionRewriter } from "./visitor.js";

const byteSigns = 0x8080808080808080n;

function flagMask(value: number): boolean {
  const and = binary(value, b.AndInt64);
  if (!and) return false;
  return [and.left, and.right].some(operand => {
    const mask = integerConstantValue(operand, 64);
    return mask !== null && (mask & byteSigns) === mask;
  });
}

function popcountInput(value: number): number | undefined {
  if (b.getExpressionId(value) !== b.UnaryId) return;
  const unary = b.getExpressionInfo(value) as b.UnaryInfo;
  return unary.op === b.PopcntInt64 ? unary.value : undefined;
}

/** Replace a pair of byte-flag popcounts after the scan fuser has run. */
export class WordByteReduction extends ExpressionRewriter {
  rewrites = 0;

  protected rewrite(expr: number): number {
    const sum = binary(expr, b.AddInt64);
    const packed = popcountInput(expr);
    if (sum) {
      const first = popcountInput(sum.left), second = popcountInput(sum.right);
      if (first !== undefined && second !== undefined && flagMask(first) && flagMask(second))
        return this.fold(first, second);
    } else if (packed !== undefined) {
      const or = binary(packed, b.OrInt64);
      if (!or) return expr;
      const shifted = (value: number) => {
        const shift = binary(value, b.ShrUInt64);
        return shift && integerConstantValue(shift.right, 64) === 1n && flagMask(shift.left)
          ? shift.left : undefined;
      };
      const left = shifted(or.left), right = shifted(or.right);
      if (left !== undefined && flagMask(or.right)) return this.fold(left, or.right);
      if (right !== undefined && flagMask(or.left)) return this.fold(or.left, right);
    }
    return expr;
  }

  private fold(first: number, second: number): number {
    const m = this.module;
    // Shift once per operand, in the original evaluation order. There are at
    // most two matches per byte and sixteen in the final prefix sum.
    const lowBits = (value: number) => m.i64.shr_u(value, m.i64.const(7));
    const total = m.i64.add(lowBits(first), lowBits(second));
    this.rewrites++;
    return m.i64.shr_u(m.i64.mul(total, m.i64.const(0x0101010101010101n)), m.i64.const(56));
  }
}
