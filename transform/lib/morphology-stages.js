import b from "assemblyscript/binaryen";
import { factoredMorphology, morphologyInputs } from "./morphology-pattern.js";
import { VectorInputs } from "./vector-inputs.js";
const extrema = new Map();
for (const [lane, pairS, pairU] of [
    ["i8x16", [b.MinSVecI8x16, b.MaxSVecI8x16], [b.MinUVecI8x16, b.MaxUVecI8x16]],
    ["i16x8", [b.MinSVecI16x8, b.MaxSVecI16x8], [b.MinUVecI16x8, b.MaxUVecI16x8]],
    ["i32x4", [b.MinSVecI32x4, b.MaxSVecI32x4], [b.MinUVecI32x4, b.MaxUVecI32x4]],
]) {
    for (const [signed, [min, max]] of [[true, pairS], [false, pairU]]) {
        extrema.set(min, { lane, opposite: max, signed, minimum: true });
        extrema.set(max, { lane, opposite: min, signed, minimum: false });
    }
}
const raw = b;
function splitThree(expr, op) {
    const parts = [];
    function walk(value, depth) {
        if (depth <= 2 && b.getExpressionId(value) === b.BinaryId) {
            const pair = b.getExpressionInfo(value);
            if (pair.op === op) {
                walk(pair.left, depth + 1);
                walk(pair.right, depth + 1);
                return;
            }
        }
        parts.push(value);
    }
    walk(expr, 0);
    return parts.length === 3 ? parts : undefined;
}
export function fuseMorphologyStages(m, func, expr, stableMemory) {
    const { op } = b.getExpressionInfo(expr);
    const kind = extrema.get(op);
    if (!kind)
        return expr;
    const parts = splitThree(expr, op);
    if (!parts)
        return expr;
    const inputs = new VectorInputs(stableMemory);
    const groups = [];
    for (const part of parts) {
        const leaves = splitThree(part, kind.opposite);
        if (!leaves)
            return expr;
        const group = new Set();
        for (const leaf of leaves) {
            const key = inputs.read(leaf);
            if (key === undefined)
                return expr;
            group.add(key);
        }
        if (group.size !== 3)
            return expr;
        groups.push(group);
    }
    if (inputs.values.size !== 5)
        return expr;
    const pattern = morphologyInputs(groups);
    if (!pattern)
        return expr;
    const [a, bKey, center, d, e] = pattern;
    const lane = m[kind.lane];
    const min = kind.signed ? lane.min_s : lane.min_u;
    const max = kind.signed ? lane.max_s : lane.max_u;
    const outer = kind.minimum ? min : max;
    const inner = kind.minimum ? max : min;
    const { prefix, values } = inputs.writesLocals
        ? inputs.capture(m, func) : { prefix: [], values: inputs.values };
    const ref = (key) => m.copyExpression(values.get(key));
    const dValue = ref(d);
    let pivot = dValue, repeated = m.copyExpression(dValue);
    if (b.getExpressionId(dValue) !== b.LocalGetId) {
        const slot = raw._BinaryenFunctionAddVar(func, b.v128);
        pivot = m.local.tee(slot, dValue, b.v128);
        repeated = m.local.get(slot, b.v128);
    }
    const fused = factoredMorphology([ref(a), ref(bKey), ref(center), repeated, ref(e)], inner, outer, pivot);
    return prefix.length ? m.block(null, [...prefix, fused], b.v128) : fused;
}
