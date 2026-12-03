import b from "assemblyscript/binaryen";
const byteComparisons = new Set([
    b.EqVecI8x16,
    b.NeVecI8x16,
    b.LtSVecI8x16,
    b.LtUVecI8x16,
    b.LeSVecI8x16,
    b.LeUVecI8x16,
    b.GtSVecI8x16,
    b.GtUVecI8x16,
    b.GeSVecI8x16,
    b.GeUVecI8x16,
]);
function independent(expr, counters) {
    const n = b.getExpressionInfo(expr);
    switch (n.id) {
        case b.LocalGetId:
            return !counters.has(n.index);
        case b.LocalSetId: {
            const set = n;
            return !counters.has(set.index) && independent(set.value, counters);
        }
        case b.ConstId:
        case b.GlobalGetId:
            return true;
        case b.UnaryId:
            return independent(n.value, counters);
        case b.LoadId:
            return independent(n.ptr, counters);
        case b.BinaryId: {
            const op = n;
            return independent(op.left, counters) && independent(op.right, counters);
        }
        default:
            return false;
    }
}
export function batchMaskCounts(m, func, body, pos, label, enough, copyAt) {
    if (body.length !== 2)
        return 0;
    const updates = [];
    for (const expr of body) {
        const set = b.getExpressionInfo(expr);
        if (set.id !== b.LocalSetId || set.isTee)
            return 0;
        const add = b.getExpressionInfo(set.value);
        if (add.id !== b.BinaryId || add.op !== b.AddInt32)
            return 0;
        const read = b.getExpressionInfo(add.left);
        const count = b.getExpressionInfo(add.right);
        if (read.id !== b.LocalGetId ||
            read.index !== set.index ||
            count.id !== b.UnaryId ||
            count.op !== b.PopcntInt32)
            return 0;
        const mask = b.getExpressionInfo(count.value);
        if (mask.id !== b.UnaryId || mask.op !== b.BitmaskVecI8x16)
            return 0;
        const pred = b.getExpressionInfo(mask.value);
        if (pred.id !== b.BinaryId || !byteComparisons.has(pred.op))
            return 0;
        updates.push({ index: set.index, predicate: mask.value });
    }
    const counters = new Set(updates.map((update) => update.index));
    if (counters.size !== 2 ||
        !updates.every((u) => independent(u.predicate, counters)))
        return 0;
    const raw = b;
    const local = (type) => raw._BinaryenFunctionAddVar(func, type);
    const word = (i) => m.local.get(i, b.i32);
    const vec = (i) => m.local.get(i, b.v128);
    const end = local(b.i32);
    const requested = Number(process.env["AS_SIMD_BATCH_WIDTH"]);
    const width = [2, 8].includes(requested) ? requested : 4;
    const sums = updates.map(() => Array.from({ length: width }, () => local(b.v128)));
    const init = sums
        .flat()
        .map((i) => m.local.set(i, m.i8x16.splat(m.i32.const(0))));
    const steps = [];
    for (let k = 0; k < width; ++k) {
        for (const [i, update] of updates.entries()) {
            const acc = sums[i][k];
            steps.push(m.local.set(acc, m.i8x16.sub(vec(acc), copyAt(update.predicate, k))));
        }
    }
    const flush = updates.map((u, i) => {
        let parts = sums[i].map(vec);
        while (parts.length > 1) {
            const pairs = [];
            for (let j = 0; j < parts.length; j += 2)
                pairs.push(m.i8x16.add(parts[j], parts[j + 1]));
            parts = pairs;
        }
        const bytes = parts[0];
        const tmp = local(b.v128);
        const widened = m.i32x4.extadd_pairwise_i16x8_u(m.i16x8.extadd_pairwise_i8x16_u(bytes));
        const lane = (n) => m.i32x4.extract_lane(vec(tmp), n);
        return m.block(null, [
            m.local.set(tmp, widened),
            m.local.set(u.index, m.i32.add(word(u.index), m.i32.add(m.i32.add(lane(0), lane(1)), m.i32.add(lane(2), lane(3))))),
        ]);
    });
    const inner = label + "-inner";
    return m.if(enough(), m.loop(label, m.block(null, [
        ...init,
        m.local.set(end, m.i32.add(word(pos), m.i32.const(2048))),
        m.loop(inner, m.block(null, [
            ...steps,
            m.local.set(pos, m.i32.add(word(pos), m.i32.const(16 * width))),
            m.br(inner, m.i32.ne(word(pos), word(end))),
        ])),
        ...flush,
        m.br(label, enough()),
    ])));
}
