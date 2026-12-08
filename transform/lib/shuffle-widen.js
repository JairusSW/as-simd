import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { vectorLoopExpressions } from "./loop-constants.js";
import { ExpressionRewriter } from "./visitor.js";
function zeroVector(m, expr) {
    return integerSplat(m, expr, 32) === 0 ||
        integerSplat(m, expr, 16) === 0 ||
        integerSplat(m, expr, 8) === 0;
}
class ZeroLocals extends ExpressionRewriter {
    invalid = new Set();
    complete = true;
    find(func) {
        const { params, vars, body } = b.getFunctionInfo(func);
        this.visit(body);
        if (!this.complete)
            return new Set();
        const first = b.expandType(params).length;
        return new Set(vars.flatMap((type, i) => type === b.v128 && !this.invalid.has(first + i) ? [first + i] : []));
    }
    visit(expr) {
        if (!expr || !this.complete)
            return expr;
        try {
            this.complete = vectorLoopExpressions.has(b.getExpressionInfo(expr).id);
        }
        catch {
            this.complete = false;
        }
        if (!this.complete) {
            return expr;
        }
        return super.visit(expr);
    }
    rewrite(expr) {
        if (b.getExpressionId(expr) === b.LocalSetId) {
            const write = b.getExpressionInfo(expr);
            if (b.getExpressionType(write.value) === b.v128 && !zeroVector(this.module, write.value))
                this.invalid.add(write.index);
        }
        return expr;
    }
}
export class ShuffleWidener extends ExpressionRewriter {
    rewrites = 0;
    zeros = new Map();
    rewrite(expr) {
        if (b.getExpressionId(expr) !== b.SIMDShuffleId)
            return expr;
        const m = this.module;
        const { left, right, mask } = b.getExpressionInfo(expr);
        const inputBase = mask[0] & 16;
        const first = mask[0] - inputBase;
        if (first !== 0 && first !== 8)
            return expr;
        const width = [1, 2, 4].find(width => mask.every((index, byte) => {
            const laneByte = byte % (width * 2);
            return laneByte < width
                ? index === mask[0] + Math.floor(byte / (width * 2)) * width + laneByte
                : (index & 16) !== inputBase;
        }));
        if (width === undefined)
            return expr;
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
            if (!slots.has(value.index))
                return expr;
        }
        else if (value.id === b.LocalSetId) {
            const write = value;
            if (!write.isTee || !zeroVector(m, write.value))
                return expr;
            if (!inputBase && (b.getExpressionId(input) !== b.LocalGetId ||
                b.getExpressionInfo(input).index === write.index))
                return expr;
            keepWrite = true;
        }
        else if (!zeroVector(m, zero))
            return expr;
        const extended = width === 1
            ? (first ? m.i16x8.extend_high_i8x16_u(input) : m.i16x8.extend_low_i8x16_u(input))
            : width === 2
                ? (first ? m.i32x4.extend_high_i16x8_u(input) : m.i32x4.extend_low_i16x8_u(input))
                : (first ? m.i64x2.extend_high_i32x4_u(input) : m.i64x2.extend_low_i32x4_u(input));
        this.rewrites++;
        return keepWrite ? m.block(null, [m.drop(zero), extended], b.v128) : extended;
    }
}
