import b from "assemblyscript/binaryen";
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
export function lowerWordRecurrences(m, func, expr) {
    const loop = b.getExpressionInfo(expr);
    if (m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory) ||
        !m.hasMemory() ||
        m.getMemoryInfo().shared ||
        b.getExpressionId(loop.body) !== b.BlockId)
        return expr;
    const body = b.getExpressionInfo(loop.body);
    const steps = body.children;
    if (body.type !== b.none || steps.length < 3)
        return expr;
    const back = b.getExpressionInfo(steps[steps.length - 1]);
    if (back.id !== b.BreakId ||
        back.name !== loop.name ||
        back.value ||
        !back.condition)
        return expr;
    const a = recurrence(steps[0]), c = recurrence(steps[1]);
    if (!a || !c || new Set([a.state, a.sum, c.state, c.sum]).size !== 4)
        return expr;
    if (!counter(back.condition) || !steps.slice(2, -1).every(counter))
        return expr;
    const init = [], updates = [], finish = [];
    const word = (slot) => m.local.get(slot, b.i64);
    const pack = (lo, hi) => m.i64x2.replace_lane(m.i64x2.splat(word(lo)), 1, word(hi));
    for (const r of [a, c]) {
        const states = [], sums = [];
        for (const lane of [0, 1]) {
            const state = raw._BinaryenFunctionAddVar(func, b.i64);
            const sum = raw._BinaryenFunctionAddVar(func, b.i64);
            states.push(state);
            sums.push(sum);
            init.push(m.local.set(state, m.i64x2.extract_lane(m.local.get(r.state, b.v128), lane)));
            const scalar = (e) => m.i64x2.extract_lane(m.copyExpression(e), lane);
            const load = m.i64.load(r.load.offset + 8 * lane, Math.min(8, r.load.align), m.copyExpression(r.load.ptr));
            const next = m.i64.add(word(state), m.i64.mul(load, scalar(r.factor)));
            const rotated = m.i64.rotl(m.local.tee(sum, next, b.i64), m.i64.const(r.distance));
            updates.push(m.local.set(state, m.i64.mul(rotated, scalar(r.scale))));
        }
        finish.push(m.local.set(r.state, pack(states[0], states[1])), m.local.set(r.sum, pack(sums[0], sums[1])));
    }
    const run = m.loop(loop.name, m.block(body.name, [...updates, ...steps.slice(2)]));
    return m.block(null, [...init, run, ...finish]);
}
