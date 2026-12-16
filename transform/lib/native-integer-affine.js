import b from "assemblyscript/binaryen";
import { integerAffine, } from "./integer-affine.js";
import { integerConstantValue } from "./swar.js";
import { immutableConstantInput } from "./integer-splat.js";
const families = [
    [
        8,
        b.AddVecI8x16,
        b.SubVecI8x16,
        undefined,
        b.NegVecI8x16,
        b.ShlVecI8x16,
        b.SplatVecI8x16,
    ],
    [
        16,
        b.AddVecI16x8,
        b.SubVecI16x8,
        b.MulVecI16x8,
        b.NegVecI16x8,
        b.ShlVecI16x8,
        b.SplatVecI16x8,
    ],
    [
        32,
        b.AddVecI32x4,
        b.SubVecI32x4,
        b.MulVecI32x4,
        b.NegVecI32x4,
        b.ShlVecI32x4,
        b.SplatVecI32x4,
    ],
    [
        64,
        b.AddVecI64x2,
        b.SubVecI64x2,
        b.MulVecI64x2,
        b.NegVecI64x2,
        b.ShlVecI64x2,
        b.SplatVecI64x2,
    ],
];
const operations = new Map(families.flatMap((family) => family
    .slice(1, 6)
    .filter((op) => op !== undefined)
    .map((op) => [op, family])));
const repeat = (width, value) => Array(128 / width).fill(value);
function literal(m, expr, width, splat) {
    const info = b.getExpressionInfo(immutableConstantInput(m, expr));
    if (info.id === b.ConstId && info.type === b.v128) {
        const bytes = info.value;
        const stride = width / 8;
        const lanes = [];
        for (let offset = 0; offset < bytes.length; offset += stride) {
            let value = 0n;
            for (let byte = stride - 1; byte >= 0; byte--) {
                value = (value << 8n) | BigInt(bytes[offset + byte] & 255);
            }
            lanes.push(value);
        }
        return lanes;
    }
    if (info.id === b.UnaryId && info.op === splat) {
        const constant = integerConstantValue(immutableConstantInput(m, info.value), width === 64 ? 64 : 32);
        if (constant !== null)
            return repeat(width, constant);
    }
    return undefined;
}
function stage(m, expr) {
    const id = b.getExpressionId(expr);
    if (id !== b.BinaryId && id !== b.UnaryId && id !== b.SIMDShiftId)
        return;
    const info = b.getExpressionInfo(expr);
    const family = operations.get(info.op);
    if (!family)
        return;
    const [width, add, sub, , neg, shl, splat] = family;
    if (info.op === neg) {
        return {
            input: info.value,
            width,
            op: "rsub",
            constants: repeat(width, 0n),
        };
    }
    if (info.op === shl) {
        const { vec, shift } = info;
        const bits = integerConstantValue(immutableConstantInput(m, shift), 32);
        if (bits !== null) {
            const factor = 1n << (bits & BigInt(width - 1));
            return {
                input: vec,
                width,
                op: "shift",
                constants: repeat(width, factor),
            };
        }
        return;
    }
    const { left, right } = info;
    const op = info.op === add ? "add" : info.op === sub ? "sub" : "mul";
    const rhs = literal(m, right, width, splat);
    if (rhs)
        return { input: left, width, op, constants: rhs };
    const lhs = literal(m, left, width, splat);
    if (lhs)
        return {
            input: right,
            width,
            op: op === "sub" ? "rsub" : op,
            constants: lhs,
        };
    return undefined;
}
function laneOps(m, width) {
    return width === 8 ? m.i8x16 : width === 16 ? m.i16x8 : width === 32 ? m.i32x4 : m.i64x2;
}
function vectorLiteral(m, width, lanes) {
    return m.v128.const(lanes.flatMap((value) => Array.from({ length: width / 8 }, (_, byte) => Number((value >> BigInt(byte * 8)) & 255n))));
}
function factorIntegerProducts(m, expr, qwordOnly) {
    if (b.getExpressionId(expr) !== b.BinaryId)
        return expr;
    const pair = b.getExpressionInfo(expr);
    const family = operations.get(pair.op);
    if (!family)
        return expr;
    const [width, add, sub, multiply] = family;
    if (multiply === undefined || (qwordOnly && width !== 64) || (pair.op !== add && pair.op !== sub))
        return expr;
    const left = stage(m, pair.left), right = stage(m, pair.right);
    if (left?.op !== "mul" || right?.op !== "mul" || left.width !== width || right.width !== width ||
        !left.constants.every((value, lane) => BigInt.asUintN(width, value) === BigInt.asUintN(width, right.constants[lane])))
        return expr;
    const lanes = width === 16 ? m.i16x8 : width === 32 ? m.i32x4 : m.i64x2;
    const combined = pair.op === add ? lanes.add(left.input, right.input) : lanes.sub(left.input, right.input);
    return lanes.mul(combined, vectorLiteral(m, width, left.constants));
}
export function fuseIntegerAffine(m, expr, factorProducts) {
    if (factorProducts) {
        const factored = factorIntegerProducts(m, expr, factorProducts === "qword");
        if (factored !== expr)
            return factored;
    }
    const outer = stage(m, expr);
    if (!outer)
        return expr;
    const plan = integerAffine(outer, input => stage(m, input));
    if (!plan ||
        plan.cost >= plan.stages ||
        (plan.scale === "mul" && (!plan.multiplies || plan.width === 8)))
        return expr;
    const set = (lanes) => vectorLiteral(m, plan.width, lanes);
    const lanes = laneOps(m, plan.width);
    const { input } = plan;
    if (plan.scale === "zero")
        return m.block(null, [m.drop(input), set(plan.biases)], b.v128);
    if (plan.scale === "negate")
        return plan.biased ? lanes.sub(set(plan.biases), input) : lanes.neg(input);
    const scaled = plan.scale === "identity"
        ? input
        : plan.scale === "shift"
            ? lanes.shl(input, m.i32.const(plan.multipliers[0].toString(2).length - 1))
            : (plan.width === 16
                ? m.i16x8
                : plan.width === 32
                    ? m.i32x4
                    : m.i64x2).mul(input, set(plan.multipliers));
    return plan.biased ? lanes.add(scaled, set(plan.biases)) : scaled;
}
