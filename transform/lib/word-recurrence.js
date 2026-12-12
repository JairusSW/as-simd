import b from "assemblyscript/binaryen";
import { simdTarget } from "./target.js";
const raw = b;
function binary(expr, op) {
    const n = b.getExpressionInfo(expr);
    if (n.id === b.BinaryId && n.op === op)
        return n;
    return undefined;
}
function multiplier(expr) {
    const n = b.getExpressionInfo(expr);
    return (n.type === b.v128 &&
        (n.id === b.ConstId ||
            (n.id === b.UnaryId &&
                n.op === b.SplatVecI64x2 &&
                [b.ConstId, b.LocalGetId, b.GlobalGetId].includes(b.getExpressionId(n.value)))));
}
function product(expr) {
    const n = binary(expr, b.MulVecI64x2);
    if (!n)
        return;
    if (multiplier(n.right))
        return { x: n.left, factor: n.right };
    if (multiplier(n.left))
        return { x: n.right, factor: n.left };
    return undefined;
}
function recurrence(expr) {
    const state = b.getExpressionInfo(expr);
    if (state.id !== b.LocalSetId || state.isTee)
        return;
    const output = product(state.value);
    if (!output)
        return;
    const rotate = binary(output.x, b.OrVec128);
    if (!rotate)
        return;
    const first = b.getExpressionInfo(rotate.left);
    const second = b.getExpressionInfo(rotate.right);
    if (first.id !== b.SIMDShiftId ||
        second.id !== b.SIMDShiftId ||
        !((first.op === b.ShlVecI64x2 && second.op === b.ShrUVecI64x2) ||
            (first.op === b.ShrUVecI64x2 && second.op === b.ShlVecI64x2)))
        return;
    const a = b.getExpressionInfo(first.shift);
    const c = b.getExpressionInfo(second.shift);
    if (a.id !== b.ConstId ||
        c.id !== b.ConstId ||
        ((a.value + c.value) & 63) !== 0)
        return;
    const saved = b.getExpressionInfo(first.vec);
    const read = b.getExpressionInfo(second.vec);
    if (saved.id !== b.LocalSetId ||
        !saved.isTee ||
        read.id !== b.LocalGetId ||
        saved.index !== read.index ||
        saved.index === state.index)
        return;
    const sum = binary(saved.value, b.AddVecI64x2);
    if (!sum)
        return;
    for (const [prior, term] of [
        [sum.left, sum.right],
        [sum.right, sum.left],
    ]) {
        const source = b.getExpressionInfo(prior);
        if (source.id !== b.LocalGetId || source.index !== state.index)
            continue;
        const input = product(term);
        if (!input)
            continue;
        const load = b.getExpressionInfo(input.x);
        if (load.id !== b.LoadId ||
            load.bytes !== 16 ||
            load.isAtomic ||
            load.offset < 0 ||
            load.offset > 0xfffffff7 ||
            ![b.LocalGetId, b.ConstId].includes(b.getExpressionId(load.ptr)))
            continue;
        const shift = first.op === b.ShlVecI64x2 ? a : c;
        return {
            state: state.index,
            sum: saved.index,
            load,
            factor: input.factor,
            scale: output.factor,
            distance: shift.value & 63,
        };
    }
    return undefined;
}
function counter(expr) {
    const n = b.getExpressionInfo(expr);
    switch (n.id) {
        case b.LocalGetId:
        case b.ConstId:
            return n.type === b.i32;
        case b.LocalSetId:
            return counter(n.value);
        case b.BinaryId: {
            const { left, right } = n;
            return n.type === b.i32 && counter(left) && counter(right);
        }
        default:
            return false;
    }
}
function cursorUpdate(expr, operator, stride) {
    const update = b.getExpressionInfo(expr);
    if (update.id !== b.LocalSetId)
        return;
    const arithmetic = binary(update.value, operator);
    if (!arithmetic)
        return;
    const cursor = b.getExpressionInfo(arithmetic.left);
    const step = b.getExpressionInfo(arithmetic.right);
    if (cursor.id === b.LocalGetId && cursor.index === update.index &&
        step.id === b.ConstId && step.value === stride)
        return update;
    return undefined;
}
function recurrenceStripes(m, first, second, counters, back, updates, precompute) {
    const setting = process.env["AS_SIMD_WORD_RECURRENCE_STRIPES"];
    const early = /^(early|mixed)(2|4)$/.exec(setting ?? "");
    const width = early ? Number(early[2]) : setting === undefined && simdTarget() === "x64" &&
        process.env["AS_SIMD_ENGINE"] === "wago" ? 2 : Number(setting);
    if ((width !== 2 && width !== 4) || counters.length !== 1)
        return 0;
    const advance = cursorUpdate(counters[0], b.AddInt32, 32);
    const compare = binary(back.condition, b.GeUInt32);
    if (!advance || advance.isTee || !compare)
        return 0;
    const remaining = cursorUpdate(compare.left, b.SubInt32, 32);
    const minimum = b.getExpressionInfo(compare.right);
    if (!remaining || !remaining.isTee || advance.index === remaining.index ||
        minimum.id !== b.ConstId || minimum.value !== 32)
        return 0;
    for (const [lane, r] of [first, second].entries()) {
        const load = b.getExpressionInfo(r.load.ptr);
        if (load.id !== b.LocalGetId || load.index !== advance.index ||
            r.load.offset !== lane * 16)
            return 0;
    }
    const take = width * 32;
    const cursor = () => m.local.get(advance.index, b.i32);
    const bytes = () => m.local.get(remaining.index, b.i32);
    const room = () => m.i32.ge_u(bytes(), m.i32.const(take + 32));
    const inBounds = () => m.i64.le_u(m.i64.add(m.i64.extend_u(cursor()), m.i64.extend_u(bytes())), m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16)));
    const label = back.name + "-as-simd-stripes";
    const body = early ? precompute(width, early[1] === "mixed") :
        Array.from({ length: width }, (_, i) => updates(i * 32)).flat();
    body.push(m.local.set(advance.index, m.i32.add(cursor(), m.i32.const(take))));
    body.push(m.local.set(remaining.index, m.i32.sub(bytes(), m.i32.const(take))));
    body.push(m.br(label, room()));
    return m.if(room(), m.if(inBounds(), m.loop(label, m.block(null, body))));
}
export function lowerWordRecurrences(m, func, expr) {
    const loop = b.getExpressionInfo(expr);
    if (m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.SharedEverything) ||
        !m.hasMemory() ||
        m.getMemoryInfo().shared ||
        b.getExpressionId(loop.body) !== b.BlockId)
        return expr;
    const body = b.getExpressionInfo(loop.body);
    const steps = body.children;
    if (body.type !== b.none || steps.length < 2)
        return expr;
    const back = b.getExpressionInfo(steps[steps.length - 1]);
    if (back.id !== b.BreakId ||
        back.name !== loop.name ||
        back.value ||
        !back.condition)
        return expr;
    const recurrences = [];
    while (recurrences.length < steps.length - 1) {
        const match = recurrence(steps[recurrences.length]);
        if (!match)
            break;
        recurrences.push(match);
    }
    const tail = steps.slice(recurrences.length);
    const locals = new Set(recurrences.flatMap(({ state, sum }) => [state, sum]));
    if (recurrences.length < 1 || recurrences.length > 4 || locals.size !== 2 * recurrences.length ||
        !counter(back.condition) || !tail.slice(0, -1).every(counter))
        return expr;
    const init = [], updates = [], finish = [];
    const word = (slot) => m.local.get(slot, b.i64);
    const pack = (lo, hi) => m.i64x2.replace_lane(m.i64x2.splat(word(lo)), 1, word(hi));
    for (const r of recurrences) {
        const states = [], sums = [];
        for (const lane of [0, 1]) {
            const state = raw._BinaryenFunctionAddVar(func, b.i64);
            const sum = raw._BinaryenFunctionAddVar(func, b.i64);
            states.push(state);
            sums.push(sum);
            init.push(m.local.set(state, m.i64x2.extract_lane(m.local.get(r.state, b.v128), lane)));
            const scalar = (e) => m.i64x2.extract_lane(m.copyExpression(e), lane);
            const multiply = (offset) => {
                const load = m.i64.load(r.load.offset + 8 * lane + offset, Math.min(8, r.load.align), m.copyExpression(r.load.ptr));
                return m.i64.mul(load, scalar(r.factor));
            };
            const apply = (product) => {
                const next = m.i64.add(word(state), product);
                return m.local.set(state, m.i64.mul(m.i64.rotl(m.local.tee(sum, next, b.i64), m.i64.const(r.distance)), scalar(r.scale)));
            };
            updates.push({ multiply, apply });
        }
        finish.push(m.local.set(r.state, pack(states[0], states[1])), m.local.set(r.sum, pack(sums[0], sums[1])));
    }
    const lower = (offset) => updates.map(update => update.apply(update.multiply(offset)));
    const [a, c] = recurrences;
    const precompute = (width, mixed) => {
        const early = [];
        const rounds = [];
        for (let stripe = 0; stripe < width; stripe++) {
            const offset = stripe * 32;
            let vector;
            if (mixed) {
                vector = raw._BinaryenFunctionAddVar(func, b.v128);
                const inputs = m.v128.load(a.load.offset + offset, a.load.align, m.copyExpression(a.load.ptr));
                early.push(m.local.set(vector, m.i64x2.mul(inputs, m.copyExpression(a.factor))));
            }
            for (const [lane, update] of updates.entries()) {
                if (vector !== undefined && lane < 2) {
                    rounds.push(update.apply(m.i64x2.extract_lane(m.local.get(vector, b.v128), lane)));
                }
                else {
                    const term = raw._BinaryenFunctionAddVar(func, b.i64);
                    early.push(m.local.set(term, update.multiply(offset)));
                    rounds.push(update.apply(word(term)));
                }
            }
        }
        return [...early, ...rounds];
    };
    const stripes = recurrences.length === 2
        ? recurrenceStripes(m, a, c, tail.slice(0, -1), back, lower, precompute) : 0;
    const run = m.loop(loop.name, m.block(body.name, [...lower(0), ...tail]));
    return m.block(null, [...init, ...(stripes ? [stripes] : []), run, ...finish]);
}
