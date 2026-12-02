import b from "assemblyscript/binaryen";
import { ByteSetRewriter } from "./byte-set.js";
import { integerSplat } from "./integer-splat.js";
const comparisons = new Map([
    [b.EqVecI16x8, b.EqVecI8x16],
    [b.NeVecI16x8, b.NeVecI8x16],
    [b.LtUVecI16x8, b.LtUVecI8x16],
    [b.LtSVecI16x8, b.LtSVecI8x16],
    [b.LeUVecI16x8, b.LeUVecI8x16],
    [b.LeSVecI16x8, b.LeSVecI8x16],
    [b.GtUVecI16x8, b.GtUVecI8x16],
    [b.GtSVecI16x8, b.GtSVecI8x16],
    [b.GeUVecI16x8, b.GeUVecI8x16],
    [b.GeSVecI16x8, b.GeSVecI8x16],
]);
const raw = b;
export function packedPredicate(m, func, left, right) {
    if (!func)
        return 0;
    const inputs = [];
    const locals = [];
    const program = [];
    let budget = 32;
    function match(a, c) {
        if (--budget < 0)
            return false;
        const x = b.getExpressionInfo(a), y = b.getExpressionInfo(c);
        if (x.id !== b.BinaryId || y.id !== b.BinaryId || x.op !== y.op)
            return false;
        if (x.op === b.OrVec128 || x.op === b.AndVec128 || x.op === b.XorVec128) {
            if (!match(x.left, y.left) || !match(x.right, y.right))
                return false;
            program.push({ op: x.op });
            return true;
        }
        const op = comparisons.get(x.op);
        if (op === undefined)
            return false;
        const k = integerSplat(m, x.right, 16);
        if (k === undefined || integerSplat(m, y.right, 16) !== k)
            return false;
        const signed = (k << 16) >> 16;
        if (signed <= -128 || signed >= 127)
            return false;
        const operands = [x.left, y.left];
        for (const [i, operand] of operands.entries()) {
            const v = b.getExpressionInfo(operand);
            if (program.length === 0) {
                inputs.push(operand);
                locals.push(v.id === b.LocalGetId || v.id === b.LocalSetId
                    ? v.index
                    : -1);
            }
            else if (v.id !== b.LocalGetId ||
                v.index !== locals[i])
                return false;
        }
        program.push({ op, constant: signed & 255 });
        return true;
    }
    if (!match(left, right))
        return 0;
    const packed = m.i8x16.narrow_i16x8_s(inputs[0], inputs[1]);
    const slot = program.length === 1 ? -1 : raw._BinaryenFunctionAddVar(func, b.v128);
    const stack = [];
    for (const { op, constant } of program) {
        if (constant !== undefined) {
            const x = slot < 0 ? packed : m.local.get(slot, b.v128);
            stack.push(raw._BinaryenBinary(m.ptr, op, x, m.v128.const(Array(16).fill(constant))));
        }
        else {
            const c = stack.pop(), a = stack.pop();
            stack.push(raw._BinaryenBinary(m.ptr, op, a, c));
        }
    }
    const result = process.env["AS_SIMD_BYTE_SET"] === "0"
        ? stack[0]
        : new ByteSetRewriter(m).rewrite(stack[0]);
    return slot < 0
        ? result
        : m.block(null, [m.local.set(slot, packed), result], b.v128);
}
