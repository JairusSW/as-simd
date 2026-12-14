import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { vectorLoopExpressions } from "./loop-constants.js";
import { ExpressionRewriter } from "./visitor.js";
const raw = b;
function node(expr, id) {
    return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) : undefined;
}
function immediate(expr) {
    const value = node(expr, b.ConstId)?.value;
    return typeof value === "number" ? value : undefined;
}
export function packShiftedNarrow(m, expr) {
    const op = node(expr, b.BinaryId);
    if (op?.type !== b.v128)
        return expr;
    const signed = op.op === b.NarrowSVecI16x8ToVecI8x16 || op.op === b.NarrowSVecI32x4ToVecI16x8;
    const bytes = op.op === b.NarrowUVecI16x8ToVecI8x16 || op.op === b.NarrowSVecI16x8ToVecI8x16 ? 1 :
        op.op === b.NarrowUVecI32x4ToVecI16x8 || op.op === b.NarrowSVecI32x4ToVecI16x8 ? 2 : 0;
    if (!bytes)
        return expr;
    const left = node(op.left, b.SIMDShiftId);
    const right = node(op.right, b.SIMDShiftId);
    if (!left || !right || left.op !== right.op)
        return expr;
    const arithmetic = left.op === (bytes === 1 ? b.ShrSVecI16x8 : b.ShrSVecI32x4);
    if (!arithmetic && left.op !== (bytes === 1 ? b.ShrUVecI16x8 : b.ShrUVecI32x4))
        return expr;
    const width = 8 * bytes, mask = 2 * width - 1;
    const lo = immediate(left.shift), hi = immediate(right.shift);
    if (lo === undefined || hi === undefined || (lo & mask) < width || (lo & mask) !== (hi & mask))
        return expr;
    const lanes = bytes === 1 ? m.i8x16 : m.i16x8;
    const indices = Array.from({ length: 16 }, (_, i) => (i - i % bytes) * 2 + i % bytes + bytes);
    const packed = m.i8x16.shuffle(left.vec, right.vec, indices);
    const remaining = (lo & mask) - width;
    const value = remaining ? (arithmetic ? lanes.shr_s : lanes.shr_u)(packed, m.i32.const(remaining)) : packed;
    if (arithmetic && !signed)
        return lanes.max_s(value, m.v128.const(Array(16).fill(0)));
    if (!arithmetic && signed && !remaining)
        return lanes.min_u(value, lanes.splat(m.i32.const((1 << (width - 1)) - 1)));
    return value;
}
class EntryConstants extends ExpressionRewriter {
    definitions = new Map();
    writes = new Map();
    complete = true;
    scan(func) {
        const body = b.getFunctionInfo(func).body;
        for (const statement of node(body, b.BlockId)?.children ?? []) {
            const write = node(statement, b.LocalSetId);
            if (!write || write.isTee || b.getExpressionId(write.value) !== b.ConstId)
                break;
            this.definitions.set(write.index, write.value);
        }
        if (this.definitions.size)
            this.visit(body);
    }
    splat(index, width) {
        const definition = this.complete && this.writes.get(index) === 1 ? this.definitions.get(index) : undefined;
        return definition === undefined ? undefined : integerSplat(this.module, definition, width);
    }
    visit(expr) {
        if (!expr || !this.complete)
            return expr;
        const id = b.getExpressionId(expr);
        if (!vectorLoopExpressions.has(id))
            this.complete = false;
        if (!this.complete || id === b.NopId || id === b.UnreachableId)
            return expr;
        return super.visit(expr);
    }
    rewrite(expr) {
        const write = node(expr, b.LocalSetId);
        if (write)
            this.writes.set(write.index, (this.writes.get(write.index) ?? 0) + 1);
        return expr;
    }
}
function signedPairAverage(expr, splat) {
    const shift = node(expr, b.SIMDShiftId);
    if (shift?.op !== b.ShrSVecI32x4)
        return;
    const distance = immediate(shift.shift);
    if (distance === undefined || distance < 1 || distance > 15)
        return;
    const factor = 1 << (distance - 1);
    const add = node(shift.vec, b.BinaryId);
    let sum = shift.vec;
    let round = false;
    if (add?.op === b.AddVecI32x4) {
        if (splat(add.right, 32) === factor)
            sum = add.left;
        else if (splat(add.left, 32) === factor)
            sum = add.right;
        else
            return;
        round = true;
    }
    const pairwise = node(sum, b.UnaryId);
    if (factor === 1 && pairwise?.op === b.ExtAddPairwiseSVecI16x8ToI32x4)
        return { input: pairwise.value, round, normalized: true };
    const scaled = node(sum, b.SIMDShiftId);
    if (scaled?.op === b.ShlVecI32x4 && immediate(scaled.shift) === distance - 1) {
        const pair = node(scaled.vec, b.UnaryId);
        if (pair?.op === b.ExtAddPairwiseSVecI16x8ToI32x4)
            return { input: pair.value, round };
    }
    const dot = node(sum, b.BinaryId);
    if (dot?.op !== b.DotSVecI16x8ToVecI32x4)
        return;
    if (splat(dot.right, 16) === factor)
        return { input: dot.left, round };
    if (splat(dot.left, 16) === factor)
        return { input: dot.right, round };
    return undefined;
}
export function fuseSignedPairAverage(m, func, expr, packed, localCoefficients = true) {
    const narrow = node(expr, b.BinaryId);
    if (narrow?.op !== b.NarrowSVecI32x4ToVecI16x8 || narrow.type !== b.v128)
        return expr;
    let constants;
    const splat = (operand, width) => {
        const get = node(operand, b.LocalGetId);
        if (!get)
            return integerSplat(m, operand, width);
        if (!localCoefficients || !func)
            return undefined;
        if (!constants) {
            constants = new EntryConstants(m);
            constants.scan(func);
        }
        return constants.splat(get.index, width);
    };
    const left = signedPairAverage(narrow.left, splat);
    const right = left && signedPairAverage(narrow.right, splat);
    if (!left || !right || left.round !== right.round)
        return expr;
    if (!packed) {
        if (left.normalized && right.normalized)
            return expr;
        const average = (input) => {
            const sum = m.i32x4.extadd_pairwise_i16x8_s(input);
            const rounded = left.round ? m.i32x4.add(sum, m.i32x4.splat(m.i32.const(1))) : sum;
            return m.i32x4.shr_s(rounded, m.i32.const(1));
        };
        return m.i16x8.narrow_i32x4_s(average(left.input), average(right.input));
    }
    const a = raw._BinaryenFunctionAddVar(func, b.v128), c = raw._BinaryenFunctionAddVar(func, b.v128);
    const bias = () => m.i16x8.splat(m.i32.const(left.round ? 0x8000 : 0x7fff));
    const even = Array.from({ length: 16 }, (_, i) => 4 * (i >>> 1) + (i & 1));
    const odd = even.map(i => i + 2);
    const lower = m.i8x16.shuffle(m.local.tee(a, m.v128.xor(left.input, bias()), b.v128), m.local.tee(c, m.v128.xor(right.input, bias()), b.v128), even);
    const upper = m.i8x16.shuffle(m.local.get(a, b.v128), m.local.get(c, b.v128), odd);
    return m.v128.xor(m.i16x8.avgr_u(lower, upper), bias());
}
