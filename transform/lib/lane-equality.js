import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
const comparisons = [
    { bits: 16, eq: b.EqVecI16x8, ne: b.NeVecI16x8 },
    { bits: 32, eq: b.EqVecI32x4, ne: b.NeVecI32x4 },
];
function varyingBits(values, base) {
    const varied = values.reduce((mask, value) => mask | (value ^ base), 0);
    let remaining = varied;
    for (let count = 1; count < values.length; count *= 2) {
        if (!remaining)
            return;
        remaining &= remaining - 1;
    }
    return remaining === 0 ? varied >>> 0 : undefined;
}
export function fuseLaneEquality(m, expr) {
    const root = b.getExpressionInfo(expr);
    const positive = root.op === b.OrVec128;
    if (!positive && root.op !== b.AndVec128)
        return expr;
    const tests = [];
    let budget = 15;
    function collect(node) {
        if (--budget < 0)
            return false;
        const test = b.getExpressionInfo(node);
        if (test.id !== b.BinaryId)
            return false;
        if (test.op === root.op)
            return collect(test.left) && collect(test.right);
        tests.push(test);
        return true;
    }
    if (!collect(expr))
        return expr;
    const width = comparisons.find(w => tests[0].op === (positive ? w.eq : w.ne));
    if (!width)
        return expr;
    const { bits } = width;
    const full = 2 ** bits - 1;
    let first = 0;
    let index = -1;
    let mask = full;
    const members = new Set();
    for (const test of tests) {
        if (test.op !== tests[0].op)
            return expr;
        const right = integerSplat(m, test.right, bits);
        const expected = right ?? integerSplat(m, test.left, bits);
        if (expected === undefined)
            return expr;
        let input = right === undefined ? test.right : test.left;
        const and = b.getExpressionInfo(input);
        let fixed = full;
        if (and.id === b.BinaryId && and.op === b.AndVec128) {
            const rightMask = integerSplat(m, and.right, bits);
            const constant = rightMask ?? integerSplat(m, and.left, bits);
            if (constant === undefined)
                return expr;
            fixed = constant;
            input = rightMask === undefined ? and.right : and.left;
        }
        const local = b.getExpressionInfo(input);
        if (!first) {
            if (local.id !== b.LocalGetId && !(local.id === b.LocalSetId && local.isTee))
                return expr;
            first = input;
            index = local.index;
            mask = fixed;
        }
        else if (local.id !== b.LocalGetId || local.index !== index || fixed !== mask)
            return expr;
        if ((expected & ~mask) !== 0)
            return expr;
        members.add(expected);
    }
    const values = [...members];
    if (values.length & (values.length - 1))
        return expr;
    let value = values[0];
    let varying = varyingBits(values, value);
    let bias = 0;
    if (varying === undefined) {
        const ignored = (full ^ mask) >>> 0;
        const expanded = values.slice();
        for (let remaining = ignored; remaining; remaining &= remaining - 1) {
            if (expanded.length >= 16)
                return expr;
            const bit = remaining & -remaining;
            expanded.push(...expanded.map(member => (member | bit) >>> 0));
        }
        if (tests.length === 2 && ignored === 0)
            return expr;
        for (const base of expanded) {
            varying = varyingBits(expanded.map(member => ((member - base) & full) >>> 0), 0);
            if (varying !== undefined) {
                mask = full;
                value = 0;
                bias = base;
                break;
            }
        }
    }
    if (varying === undefined)
        return expr;
    const lanes = bits === 16 ? m.i16x8 : m.i32x4;
    const constant = (lane) => lanes.splat(m.i32.const(lane | 0));
    const fixed = (mask & ~varying) >>> 0;
    const shifted = bias ? lanes.sub(first, constant(bias)) : first;
    const input = fixed === full ? shifted : m.v128.and(shifted, constant(fixed));
    if (fixed === 0)
        return expr;
    const expected = constant(value & fixed);
    return positive ? lanes.eq(input, expected) : lanes.ne(input, expected);
}
