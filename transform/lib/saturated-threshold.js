import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { channelBiasChain, channelConstant, channelValues, laneValue, saturatedOffset } from "./saturated-bias.js";
const raw = b;
const families = [
    { bits: 8, signed: true, add: b.AddSatSVecI8x16, sub: b.SubSatSVecI8x16,
        high: [b.GtSVecI8x16, b.LeSVecI8x16], low: [b.GeSVecI8x16, b.LtSVecI8x16] },
    { bits: 8, signed: false, add: b.AddSatUVecI8x16, sub: b.SubSatUVecI8x16,
        high: [b.GtUVecI8x16, b.LeUVecI8x16], low: [b.GeUVecI8x16, b.LtUVecI8x16] },
    { bits: 16, signed: true, add: b.AddSatSVecI16x8, sub: b.SubSatSVecI16x8,
        high: [b.GtSVecI16x8, b.LeSVecI16x8], low: [b.GeSVecI16x8, b.LtSVecI16x8] },
    { bits: 16, signed: false, add: b.AddSatUVecI16x8, sub: b.SubSatUVecI16x8,
        high: [b.GtUVecI16x8, b.LeUVecI16x8], low: [b.GeUVecI16x8, b.LtUVecI16x8] },
];
const relations = ["gt", "le", "ge", "lt"];
const comparisons = new Map();
const differences = new Map(families.map(family => [family.sub, family]));
for (const family of families) {
    [...family.high, ...family.low].forEach((op, index) => {
        comparisons.set(op, { family, relation: relations[index], high: index < family.high.length });
    });
}
const reverseRelation = { gt: "lt", le: "ge", ge: "le", lt: "gt", eq: "eq", ne: "ne" };
export function foldChannelThreshold(m, expr) {
    const cmp = b.getExpressionInfo(expr);
    if (cmp.id !== b.BinaryId)
        return expr;
    const match = comparisons.get(cmp.op);
    if (!match)
        return foldChannelEquality(m, expr, cmp);
    const { family } = match;
    const right = channelValues(m, cmp.right, family);
    const bounds = right ?? channelValues(m, cmp.left, family);
    if (!bounds)
        return expr;
    const chain = channelBiasChain(m, right ? cmp.left : cmp.right, family);
    if (!chain)
        return expr;
    const plan = channelThresholdPlan(chain, bounds, match.relation, right === undefined);
    if (!plan)
        return expr;
    const vector = (lanes) => channelConstant(m, family.bits, lanes);
    if (plan.constant)
        return m.block(null, [m.drop(chain.base), vector(plan.constant)], b.v128);
    const op = family.high[plan.relation === "gt" ? 0 : 1];
    const folded = raw._BinaryenBinary(m.ptr, op, chain.base, vector(plan.bound));
    if (!plan.correction)
        return folded;
    return m.v128[plan.correction.op](folded, vector(plan.correction.mask));
}
export function channelThresholdPlan(chain, bounds, order, reversed) {
    if (!chain.perChannel && bounds.every(value => value === bounds[0]))
        return;
    const relation = reversed ? reverseRelation[order] : order;
    const greater = relation === "gt" || relation === "ge";
    const inclusive = relation === "ge" || relation === "lt";
    const values = chain.channels.map(({ lower, upper, delta }, i) => {
        const cutoff = bounds[i] - Number(inclusive);
        if (lower > cutoff)
            return { value: chain.max, forced: true };
        if (upper <= cutoff)
            return { value: chain.max, forced: false };
        return { value: cutoff - delta, forced: undefined };
    });
    if (values.every(({ forced }) => forced !== undefined))
        return { constant: values.map(({ forced }) => forced === greater ? -1 : 0) };
    const fix = values.some(({ forced }) => forced === true);
    if (fix && chain.length === 1)
        return;
    const correction = fix ? {
        op: greater ? "or" : "and",
        mask: values.map(({ forced }) => (greater ? forced : !forced) ? -1 : 0),
    } : undefined;
    return { relation: greater ? "gt" : "le", bound: values.map(({ value }) => value), correction };
}
export function channelLabelPlan(chain, labels, equal) {
    if (!chain.perChannel && labels.every(label => label === labels[0]))
        return;
    const { channels, min, max } = chain;
    const intervals = channels.map(({ lower, upper, delta }, lane) => {
        const label = labels[lane];
        if (label < lower || label > upper)
            return { lower: 0, upper: 0, empty: true };
        return {
            lower: label === lower ? min : label - delta,
            upper: label === upper ? max : label - delta,
            empty: false,
        };
    });
    const mask = intervals.map(({ empty }) => empty !== equal ? -1 : 0);
    if (intervals.every(({ lower, upper, empty }) => empty || upper - lower === max - min))
        return { constant: mask };
    const singleton = intervals.every(({ lower, upper }) => lower === upper);
    const lowerRail = intervals.every(({ lower, empty }) => empty || lower === min);
    const upperRail = intervals.every(({ upper, empty }) => empty || upper === max);
    const rotate = !singleton && !lowerRail && !upperRail && intervals.some(({ lower }) => lower !== 0);
    const maskEmpty = intervals.some(({ empty }) => empty);
    if (Number(rotate) + Number(maskEmpty) >= chain.length)
        return;
    const correction = maskEmpty ? { mask, op: equal ? "and" : "or" } : undefined;
    if (singleton)
        return { relation: equal ? "eq" : "ne", bound: intervals.map(({ lower }) => lower), correction };
    if (lowerRail)
        return { relation: equal ? "le" : "gt", bound: intervals.map(({ upper }) => upper), correction };
    if (upperRail)
        return { relation: equal ? "ge" : "lt", bound: intervals.map(({ lower }) => lower), correction };
    return { relation: equal ? "le" : "gt", bound: intervals.map(({ lower, upper }) => upper - lower),
        correction, unsigned: true, offsets: rotate ? intervals.map(({ lower }) => -lower) : undefined };
}
function foldChannelEquality(m, expr, cmp) {
    const bytes = cmp.op === b.EqVecI8x16 || cmp.op === b.NeVecI8x16;
    if (!bytes && cmp.op !== b.EqVecI16x8 && cmp.op !== b.NeVecI16x8)
        return expr;
    const equal = cmp.op === b.EqVecI8x16 || cmp.op === b.EqVecI16x8;
    const bits = bytes ? 8 : 16;
    for (const signed of [false, true]) {
        const format = { bits, signed };
        const right = channelValues(m, cmp.right, format);
        const labels = right ?? channelValues(m, cmp.left, format);
        if (!labels)
            return expr;
        const chain = channelBiasChain(m, right ? cmp.left : cmp.right, format);
        if (!chain)
            continue;
        const plan = channelLabelPlan(chain, labels, equal);
        if (!plan)
            return expr;
        const vector = (lanes) => channelConstant(m, bits, lanes);
        if (plan.constant)
            return m.block(null, [m.drop(chain.base), vector(plan.constant)], b.v128);
        const v = bytes ? m.i8x16 : m.i16x8;
        const comparisons = signed && !plan.unsigned ? { le: v.le_s, gt: v.gt_s, ge: v.ge_s, lt: v.lt_s } :
            { le: v.le_u, gt: v.gt_u, ge: v.ge_u, lt: v.lt_u };
        const compare = { ...comparisons, eq: v.eq, ne: v.ne }[plan.relation];
        const value = plan.offsets ? v.add(chain.base, vector(plan.offsets)) : chain.base;
        const result = compare(value, vector(plan.bound));
        if (!plan.correction)
            return result;
        return m.v128[plan.correction.op](result, vector(plan.correction.mask));
    }
    return expr;
}
export function saturatedRailRelation(bits, signed, relation, cutoff) {
    const sign = 2 ** (bits - 1);
    const raw = cutoff & (2 * sign - 1);
    const minimum = signed ? sign : 0;
    const maximum = (signed ? sign : 2 * sign) - 1;
    if (raw === maximum)
        return relation === "eq" ? "ge" : "lt";
    if (raw === minimum)
        return relation === "eq" ? "le" : "gt";
    return undefined;
}
export function magnitudeThreshold(width, relation, signed, reversed, literal, ranges) {
    const sign = 2 ** (width - 1);
    const order = reversed ? reverseRelation[relation] : relation;
    if (order === "eq" || order === "ne") {
        if (literal === 0 || literal === sign)
            return { relation: order, threshold: literal, bias: 0 };
        return;
    }
    if (signed) {
        if (literal === 0 && (order === "lt" || order === "ge"))
            return { relation: order === "lt" ? "eq" : "ne", threshold: sign, bias: 0 };
        return;
    }
    const outside = order === "gt" || order === "ge";
    const bound = literal - Number(order === "lt" || order === "ge");
    if (bound === 0)
        return { relation: outside ? "ne" : "eq", threshold: 0, bias: 0 };
    if (bound === sign - 1)
        return { relation: outside ? "eq" : "ne", threshold: sign, bias: 0 };
    if (ranges && bound > 0 && bound < sign - 1)
        return { relation: outside ? "gt" : "le", threshold: bound * 2, bias: bound };
    return undefined;
}
function compareMagnitude(m, expr) {
    const cmp = b.getExpressionInfo(expr);
    const comparison = comparisons.get(cmp.op);
    const eq = cmp.op === b.EqVecI8x16 || cmp.op === b.EqVecI16x8;
    const ne = cmp.op === b.NeVecI8x16 || cmp.op === b.NeVecI16x8;
    if (!comparison && !eq && !ne)
        return;
    const { bits, signed } = comparison?.family ??
        { bits: cmp.op === b.EqVecI8x16 || cmp.op === b.NeVecI8x16 ? 8 : 16, signed: false };
    const absOp = bits === 8 ? b.AbsVecI8x16 : b.AbsVecI16x8;
    const abs = (value) => {
        const unary = b.getExpressionInfo(value);
        return unary.id === b.UnaryId && unary.op === absOp ? unary.value : undefined;
    };
    const left = abs(cmp.left);
    const input = left ?? abs(cmp.right);
    if (input === undefined)
        return;
    const bound = integerSplat(m, left === undefined ? cmp.left : cmp.right, bits);
    if (bound === undefined)
        return;
    const order = comparison?.relation ?? (eq ? "eq" : "ne");
    const plan = magnitudeThreshold(bits, order, signed, left === undefined, bound, process.env["AS_SIMD_MAGNITUDE_THRESHOLDS"] === "range");
    if (!plan)
        return;
    const lanes = bits === 8 ? m.i8x16 : m.i16x8;
    const value = plan.bias ? lanes.add(input, lanes.splat(m.i32.const(plan.bias))) : input;
    const limit = lanes.splat(m.i32.const(plan.threshold));
    return plan.relation === "eq" ? lanes.eq(value, limit) : plan.relation === "ne" ? lanes.ne(value, limit) :
        plan.relation === "gt" ? lanes.gt_u(value, limit) : lanes.le_u(value, limit);
}
export function saturatedDifferenceRelation(relation, signed, reversed) {
    const order = reversed ? reverseRelation[relation] : relation;
    if (signed)
        return order;
    if (order === "eq" || order === "le")
        return "le";
    if (order === "ne" || order === "gt")
        return "gt";
    return undefined;
}
function compareDifferenceWithZero(m, expr) {
    const cmp = b.getExpressionInfo(expr);
    const comparison = comparisons.get(cmp.op);
    const family = comparison?.family;
    const equality = cmp.op === b.EqVecI8x16 || cmp.op === b.EqVecI16x8;
    const inequality = cmp.op === b.NeVecI8x16 || cmp.op === b.NeVecI16x8;
    if (!family && !equality && !inequality)
        return;
    const bits = family?.bits ?? (cmp.op === b.EqVecI8x16 || cmp.op === b.NeVecI8x16 ? 8 : 16);
    const left = b.getExpressionInfo(cmp.left);
    const reversed = left.id !== b.BinaryId || !differences.has(left.op);
    const diff = reversed ? b.getExpressionInfo(cmp.right) : left;
    if (diff.id !== b.BinaryId)
        return;
    const lanes = differences.get(diff.op);
    if (!lanes || lanes.bits !== bits || (family && family !== lanes) ||
        integerSplat(m, reversed ? cmp.left : cmp.right, bits) !== 0)
        return;
    const ordered = [...lanes.high, ...lanes.low];
    const relation = comparison?.relation ?? (equality ? "eq" : "ne");
    const direct = saturatedDifferenceRelation(relation, lanes.signed, reversed);
    if (!direct)
        return;
    const op = direct === "eq" || direct === "ne" ? cmp.op : ordered[relations.indexOf(direct)];
    return raw._BinaryenBinary(m.ptr, op, diff.left, diff.right);
}
export function translateSaturatedThreshold(bits, signed, crossesAbove, cutoff, offset, subtract) {
    const half = 2 ** (bits - 1);
    const threshold = laneValue(bits, signed, cutoff);
    const first = (signed ? -half : 0) + Number(!crossesAbove);
    const last = (signed ? half : 2 * half) - 1 - Number(crossesAbove);
    const bias = laneValue(bits, signed, offset);
    const adjusted = threshold + (subtract ? bias : -bias);
    return threshold >= first && threshold <= last && adjusted >= first && adjusted <= last ? adjusted : undefined;
}
export function packedComparisonThreshold(m, expr) {
    if (b.getExpressionId(expr) !== b.BinaryId)
        return;
    const cmp = b.getExpressionInfo(expr);
    const comparison = comparisons.get(cmp.op);
    if (!comparison)
        return;
    const { bits, signed } = comparison.family;
    const right = integerSplat(m, cmp.right, bits);
    const literal = right ?? integerSplat(m, cmp.left, bits);
    if (literal === undefined)
        return;
    const relation = right === undefined ? reverseRelation[comparison.relation] : comparison.relation;
    const cutoff = laneValue(bits, signed, literal) - Number(relation === "ge" || relation === "lt");
    const minimum = signed ? -(2 ** (bits - 1)) : 0;
    if (cutoff < minimum)
        return;
    return { bits, signed, cutoff, input: right === undefined ? cmp.right : cmp.left,
        greater: relation === "gt" || relation === "ge" };
}
export function wordThresholdFlags(m, read, { bits, signed, cutoff, greater }, lanes = 64 / bits) {
    const k = (value) => m.i64.const(BigInt.asIntN(64, value));
    const half = 2 ** (bits - 1);
    const repeat = ((1n << BigInt(lanes * bits)) - 1n) / (BigInt(2 * half) - 1n);
    const top = BigInt(half) * repeat;
    const bound = cutoff + (signed ? half : 0);
    const bias = BigInt(half - 1 - (bound & (half - 1))) * repeat;
    const high = signed ? m.i64.xor(read(), k(top)) : read();
    const low = m.i64.add(m.i64.and(read(), k(~top)), k(bias));
    const test = bound < half ? m.i64.or(high, low) : m.i64.and(high, low);
    const marked = m.i64.and(test, k(top));
    return greater ? marked : m.i64.xor(marked, k(top));
}
function railComparison(m, cmp, forwarded) {
    const bytes = cmp.op === b.EqVecI8x16 || cmp.op === b.NeVecI8x16;
    if (!bytes && cmp.op !== b.EqVecI16x8 && cmp.op !== b.NeVecI16x8)
        return;
    const bits = bytes ? 8 : 16;
    const right = integerSplat(m, cmp.right, bits);
    const cutoff = right ?? integerSplat(m, cmp.left, bits);
    if (cutoff === undefined)
        return;
    const input = right === undefined ? cmp.right : cmp.left;
    const value = b.getExpressionInfo(forwarded ?? input);
    if (value.id !== b.BinaryId)
        return;
    const family = families.find(f => f.bits === bits && (f.add === value.op || f.sub === value.op));
    if (!family)
        return;
    const relation = saturatedRailRelation(bits, family.signed, cmp.op === b.EqVecI8x16 || cmp.op === b.EqVecI16x8 ? "eq" : "ne", cutoff);
    if (relation !== undefined) {
        const op = [...family.high, ...family.low][relations.indexOf(relation)];
        return raw._BinaryenBinary(m.ptr, op, input, right === undefined ? cmp.left : cmp.right);
    }
    return undefined;
}
export function saturatedThreshold(m, expr, forwarded) {
    if (b.getExpressionId(expr) !== b.BinaryId)
        return;
    const cmp = b.getExpressionInfo(expr);
    const match = comparisons.get(cmp.op);
    if (!match) {
        const rail = railComparison(m, cmp, forwarded);
        return rail === undefined ? undefined : saturatedThreshold(m, rail, forwarded);
    }
    const { family, high } = match;
    const { bits, signed } = family;
    const right = integerSplat(m, cmp.right, bits);
    const cutoff = right ?? integerSplat(m, cmp.left, bits);
    if (cutoff === undefined)
        return;
    const reversed = right === undefined;
    const operand = reversed ? cmp.right : cmp.left;
    if (forwarded !== undefined && b.getExpressionId(operand) !== b.LoadId)
        return;
    const original = forwarded ?? operand;
    const crossesAbove = high !== reversed;
    let input = original, threshold = cutoff;
    for (;;) {
        const step = saturatedOffset(m, input, family);
        if (!step)
            break;
        const adjusted = translateSaturatedThreshold(bits, signed, crossesAbove, threshold, step.immediate, step.subtract);
        if (adjusted === undefined)
            break;
        threshold = adjusted;
        input = step.input;
    }
    if (input === original)
        return;
    const greater = (cmp.op === family.high[0] || cmp.op === family.low[0]) !== reversed;
    return { bits, signed, input, greater, cutoff: threshold - Number(!crossesAbove),
        compare(value) {
            const bound = (bits === 8 ? m.i8x16 : m.i16x8).splat(m.i32.const(threshold));
            return reversed ? raw._BinaryenBinary(m.ptr, cmp.op, bound, value)
                : raw._BinaryenBinary(m.ptr, cmp.op, value, bound);
        },
    };
}
export function foldSaturatedThreshold(m, expr) {
    if (process.env["AS_SIMD_MAGNITUDE_THRESHOLDS"] !== "0") {
        const magnitude = compareMagnitude(m, expr);
        if (magnitude !== undefined)
            return magnitude;
    }
    const difference = compareDifferenceWithZero(m, expr);
    if (difference !== undefined)
        return difference;
    const plan = saturatedThreshold(m, expr);
    return plan ? plan.compare(plan.input) : expr;
}
