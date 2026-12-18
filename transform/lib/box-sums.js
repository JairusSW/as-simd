import b from "assemblyscript/binaryen";
import { simdTarget } from "./target.js";
import { integerSplat } from "./integer-splat.js";
const lanes = [
    { bytes: 1, add: b.AddVecI8x16, sub: b.SubVecI8x16, mul: undefined, logical: b.ShrUVecI8x16, arithmetic: b.ShrSVecI8x16 },
    { bytes: 2, add: b.AddVecI16x8, sub: b.SubVecI16x8, mul: b.MulVecI16x8, logical: b.ShrUVecI16x8, arithmetic: b.ShrSVecI16x8 },
    { bytes: 4, add: b.AddVecI32x4, sub: b.SubVecI32x4, mul: b.MulVecI32x4, logical: b.ShrUVecI32x4, arithmetic: b.ShrSVecI32x4 },
];
export function portableBoxSums() {
    const target = simdTarget();
    return process.env["AS_SIMD_NATIVE_BOX_SUM"] === undefined && process.env["AS_SIMD_ENGINE"] === undefined &&
        (target === undefined || target === "portable" || target === "arm64" || target === "x64");
}
export function boxSumWidth() {
    const width = process.env["AS_SIMD_NATIVE_BOX_SUM"];
    if (width !== undefined)
        return /^[124](?:-index)?$/.test(width) ? width : undefined;
    if (process.env["AS_SIMD_NATIVE_WINDOWS"] !== undefined)
        return;
    if (portableBoxSums())
        return "2";
    const target = simdTarget(), engine = process.env["AS_SIMD_ENGINE"];
    if (engine !== "v8" && engine !== "jsc" && engine !== "wago")
        return;
    if (target === "arm64")
        return "4-index";
    if (target === "x64")
        return engine === "jsc" ? "2" : "4";
    return;
}
export function groupedBoxSumsEnabled() {
    const setting = process.env["AS_SIMD_NATIVE_GROUPED_BOX"];
    if (setting === "0")
        return false;
    if (setting === "1" || process.env["AS_SIMD_NATIVE_BOX_SUM"] !== undefined)
        return true;
    return !portableBoxSums() && (simdTarget() !== "x64" || process.env["AS_SIMD_ENGINE"] !== "jsc");
}
export function isBoxSumArithmetic(op) {
    return lanes.some(lane => lane.add === op || lane.sub === op);
}
function gcd(a, b) {
    while (b)
        [a, b] = [b, a % b];
    return a;
}
export function groupBoxRows(rows, laneBytes) {
    const groups = new Map();
    for (const { source, taps } of rows) {
        if (!taps.length || taps.length > 9 || taps[taps.length - 1].offset > 32 ||
            taps.some(tap => tap.offset % laneBytes !== 0))
            return;
        const magnitude = taps.reduce((common, tap) => gcd(common, Math.abs(tap.weight)), 0);
        if (!magnitude)
            return;
        const weight = taps[0].weight < 0 ? -magnitude : magnitude;
        const horizontal = taps.map(tap => ({ offset: tap.offset, weight: tap.weight / weight }));
        const key = horizontal.map(tap => [tap.offset, tap.weight].join(":")).join(",");
        const group = groups.get(key) ?? { rows: [], horizontal };
        group.rows.push({ source, weight });
        groups.set(key, group);
    }
    if (groups.size < 2 || groups.size > 3)
        return;
    return [...groups.values()];
}
export function factorBoxWeights(rows, normalize) {
    const divisor = rows[0].reduce((common, weight) => gcd(common, Math.abs(weight)), 0);
    if (!divisor)
        return;
    const horizontal = rows[0].map(weight => weight / divisor);
    const pivot = horizontal.reduce((best, weight, index) => Math.abs(weight) < Math.abs(horizontal[best]) ? index : best, 0);
    const vertical = rows.map(row => row[pivot] / horizontal[pivot]);
    if (!vertical.every((weight, row) => Number.isInteger(weight) && weight !== 0 &&
        horizontal.every((tap, i) => normalize(Math.imul(weight, tap)) === rows[row][i])))
        return;
    return { vertical, horizontal };
}
export function boxSumRow(load) {
    if (load.isAtomic || load.type !== b.v128 || load.bytes !== 16)
        return;
    const add = binary(load.ptr);
    const base = add?.op === b.AddInt32 ? add.left : load.ptr;
    return b.getExpressionId(base) === b.LocalGetId ? b.getExpressionInfo(base).index : undefined;
}
function binary(expr) {
    return b.getExpressionId(expr) === b.BinaryId ? b.getExpressionInfo(expr) : undefined;
}
export function boxSumResult(m, expr) {
    const shift = b.getExpressionId(expr) === b.SIMDShiftId ? b.getExpressionInfo(expr) : undefined;
    const root = shift?.vec ?? expr;
    const add = binary(root);
    const lane = add && lanes.find(lane => lane.add === add.op || lane.sub === add.op);
    if (!add || !lane || (shift && (b.getExpressionId(shift.shift) !== b.ConstId ||
        (shift.op !== lane.logical && shift.op !== lane.arithmetic))))
        return;
    const bits = lane.bytes === 1 ? 8 : lane.bytes === 2 ? 16 : 32;
    const ops = lane.bytes === 1 ? m.i8x16 : lane.bytes === 2 ? m.i16x8 : m.i32x4;
    const modulus = 2 ** bits;
    const normalize = (weight) => {
        const reduced = (weight >>> 0) % modulus;
        return reduced < modulus / 2 ? reduced : reduced - modulus;
    };
    return {
        input: root, bytes: lane.bytes, bits, add: lane.add, normalize,
        terms(expr) {
            if (b.getExpressionId(expr) === b.SIMDShiftId) {
                const shift = b.getExpressionInfo(expr);
                const opcode = bits === 8 ? b.ShlVecI8x16 : bits === 16 ? b.ShlVecI16x8 : b.ShlVecI32x4;
                const amount = b.getExpressionInfo(shift.shift);
                if (shift.op === opcode && amount.id === b.ConstId && typeof amount.value === "number")
                    return [[shift.vec, normalize(2 ** (amount.value & (bits - 1)))]];
            }
            const op = binary(expr);
            if (!op)
                return;
            if (op.op === lane.add || op.op === lane.sub)
                return [[op.left, 1], [op.right, op.op === lane.add ? 1 : -1]];
            if (op.op !== lane.mul)
                return;
            const right = integerSplat(m, op.right, bits);
            const weight = right ?? integerSplat(m, op.left, bits);
            if (weight)
                return [[right === undefined ? op.right : op.left, normalize(weight)]];
            return undefined;
        },
        column(values) {
            const positive = [], negative = [];
            for (const { value, weight } of values) {
                const magnitude = Math.abs(weight);
                let scaled = value;
                if (magnitude !== 1) {
                    scaled = Number.isInteger(Math.log2(magnitude)) ? ops.shl(value, m.i32.const(Math.log2(magnitude))) :
                        lane.bytes === 2 ? m.i16x8.mul(value, m.i16x8.splat(m.i32.const(magnitude))) :
                            m.i32x4.mul(value, m.i32x4.splat(m.i32.const(magnitude)));
                }
                (weight < 0 ? negative : positive).push(scaled);
            }
            const sum = (terms) => {
                if (!terms.length)
                    return ops.splat(m.i32.const(0));
                if (terms.length === 1)
                    return terms[0];
                const middle = terms.length >= 4 ? 2 : 1;
                return ops.add(sum(terms.slice(0, middle)), sum(terms.slice(middle)));
            };
            return negative.length ? ops.sub(sum(positive), sum(negative)) : sum(positive);
        },
        horizontal(values) {
            const groups = new Map();
            for (const { value, weight } of values) {
                const previous = groups.get(weight);
                groups.set(weight, previous === undefined ? value : ops.add(previous, value));
            }
            return this.column([...groups].map(([weight, value]) => ({ weight, value })));
        },
        finish(value, bias) {
            const normalized = bias ? ops.add(value, ops.splat(m.i32.const(bias))) : value;
            if (!shift)
                return normalized;
            const amount = m.copyExpression(shift.shift);
            return shift.op === lane.logical ? ops.shr_u(normalized, amount) : ops.shr_s(normalized, amount);
        },
    };
}
export function scheduleSeparableBox(m, width, taps, slot, column, horizontal, store) {
    const plan = planBoxTaps(m, width, taps, slot, column, horizontal);
    return { steps: [...plan.prepare, ...plan.outputs.map((value, i) => store(i * 16, value)), ...plan.advance],
        seed: plan.seed, needed: plan.needed };
}
function planBoxTaps(m, width, taps, slot, column, horizontal) {
    const carry = Math.ceil(taps[taps.length - 1].offset / 16);
    const needed = width + carry;
    const locals = Array.from({ length: needed }, slot);
    const get = (i) => m.local.get(locals[i], b.v128);
    const load = (i) => m.local.set(locals[i], column(i * 16));
    const seed = locals.slice(0, carry).map((_, i) => load(i));
    const prepare = locals.slice(carry).map((_, i) => load(i + carry));
    const outputs = Array.from({ length: width }, (_, vector) => {
        const values = taps.map(({ offset, weight }) => {
            const i = vector + (offset >> 4), shift = offset & 15;
            const value = shift ? m.i8x16.shuffle(get(i), get(i + 1), Array.from({ length: 16 }, (_, j) => shift + j)) : get(i);
            return { value, weight };
        });
        return horizontal(values);
    });
    const advance = locals.slice(0, carry).map((dst, i) => m.local.set(dst, get(width + i)));
    return { seed, prepare, outputs, advance, needed };
}
export function scheduleGroupedBox(m, width, groups, slot, load, sum, horizontal, store) {
    const plans = groups.map(group => {
        const sign = group.rows.every(row => row.weight < 0) ? -1 : 1;
        const plan = planBoxTaps(m, width, group.horizontal, slot, offset => sum(group.rows.map(({ source, weight }) => ({ value: load(source, offset), weight: sign * weight }))), horizontal);
        return { ...plan, sign };
    });
    const stores = Array.from({ length: width }, (_, i) => store(i * 16, sum(plans.map(plan => ({ value: plan.outputs[i], weight: plan.sign })))));
    return {
        seed: plans.flatMap(plan => plan.seed),
        steps: [...plans.flatMap(plan => plan.prepare), ...stores, ...plans.flatMap(plan => plan.advance)],
        needed: Math.max(...plans.map(plan => plan.needed)),
    };
}
export function scheduleBoxSum(m, width, taps, tapStride, slot, column, add, store) {
    const split = (length) => 2 ** Math.floor(Math.log2(length - 1));
    const sizes = new Map([[taps, width]]);
    for (let length = taps; length > 1; --length) {
        const vectors = sizes.get(length);
        if (!vectors)
            continue;
        const left = split(length), right = length - left;
        const halo = Math.ceil(left * tapStride / 16);
        sizes.set(left, Math.max(sizes.get(left) ?? 0, vectors));
        sizes.set(right, Math.max(sizes.get(right) ?? 0, vectors + halo));
    }
    sizes.delete(taps);
    const stages = [...sizes].sort(([a], [b]) => a - b)
        .map(([length, vectors]) => ({ length, locals: Array.from({ length: vectors }, slot) }));
    const locals = new Map(stages.map(({ length, locals }) => [length, locals]));
    const get = (length, vector) => m.local.get(locals.get(length)[vector], b.v128);
    function sum(length, vector) {
        if (length === 1)
            return column(vector * 16);
        const left = split(length), right = length - left, distance = left * tapStride;
        const first = vector + (distance >> 4), shift = distance & 15;
        const start = get(right, first);
        const tail = shift ? m.i8x16.shuffle(start, get(right, first + 1), Array.from({ length: 16 }, (_, i) => i + shift)) : start;
        return add(get(left, vector), tail);
    }
    const seed = [], steps = [];
    for (const { length, locals } of stages) {
        const carry = locals.length - width;
        for (const [vector, dst] of locals.entries()) {
            (vector < carry ? seed : steps).push(m.local.set(dst, sum(length, vector)));
        }
    }
    for (let vector = 0; vector < width; ++vector)
        steps.push(store(vector * 16, sum(taps, vector)));
    for (const { length, locals } of stages) {
        for (let i = 0; i < locals.length - width; ++i)
            steps.push(m.local.set(locals[i], get(length, width + i)));
    }
    return { seed, steps, needed: sizes.get(1) };
}
