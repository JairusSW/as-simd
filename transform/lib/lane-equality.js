import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { planLaneSet } from "./lane-set.js";
const comparisons = [
    { bits: 16, eq: b.EqVecI16x8, ne: b.NeVecI16x8 },
    { bits: 32, eq: b.EqVecI32x4, ne: b.NeVecI32x4 },
];
export function fuseLaneEquality(m, expr, halfwordsOnly = false, skipSmallUnion = false) {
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
    if (!width || halfwordsOnly && width.bits !== 16)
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
    if (skipSmallUnion && members.size === 3)
        return expr;
    const plan = planLaneSet(bits, mask, [...members], tests.length);
    if (!plan)
        return expr;
    const lanes = bits === 16 ? m.i16x8 : m.i32x4;
    const constant = (lane) => lanes.splat(m.i32.const(lane | 0));
    const shifted = plan.bias ? lanes.sub(first, constant(plan.bias)) : first;
    const input = plan.fixed === full ? shifted : m.v128.and(shifted, constant(plan.fixed));
    const compare = positive ? lanes.eq : lanes.ne;
    const main = compare(input, constant(plan.expected));
    if (plan.extra === undefined)
        return main;
    const value = m.local.get(index, b.v128);
    const masked = mask === full ? value : m.v128.and(value, constant(mask));
    const extra = compare(masked, constant(plan.extra));
    return positive ? m.v128.or(main, extra) : m.v128.and(main, extra);
}
