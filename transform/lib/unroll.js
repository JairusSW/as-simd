import b from "binaryen";
import { ExpressionRewriter } from "./visitor.js";
function canCopy(expr, count, saved, budget) {
    if (--budget.nodes < 0)
        return false;
    const n = b.getExpressionInfo(expr);
    if (n.type === b.v128)
        budget.vector = true;
    const child = (x) => canCopy(x, count, saved, budget);
    switch (n.id) {
        case b.ConstId:
            return true;
        case b.LocalGetId:
        case b.LocalSetId: {
            const local = n;
            if (n.id === b.LocalSetId)
                budget.writes.set(local.index, (budget.writes.get(local.index) ?? 0) + 1);
            return (local.index !== count &&
                local.index !== saved &&
                (n.id === b.LocalGetId || child(local.value)));
        }
        case b.UnaryId:
            return child(n.value);
        case b.BinaryId:
        case b.SIMDShuffleId: {
            const pair = n;
            return child(pair.left) && child(pair.right);
        }
        case b.LoadId:
            return child(n.ptr);
        case b.StoreId: {
            const store = n;
            return child(store.ptr) && child(store.value);
        }
        default:
            return false;
    }
}
function node(expr, id) {
    return expr && b.getExpressionId(expr) === id
        ? b.getExpressionInfo(expr)
        : undefined;
}
class InductionOffsets extends ExpressionRewriter {
    strides;
    iteration;
    constructor(module, strides, iteration) {
        super(module);
        this.strides = strides;
        this.iteration = iteration;
    }
    copy(expr) {
        return this.visit(this.module.copyExpression(expr));
    }
    rewrite(expr) {
        const local = node(expr, b.LocalGetId);
        const stride = local && this.strides.get(local.index);
        return stride
            ? this.module.i32.add(expr, this.module.i32.const(stride * this.iteration))
            : expr;
    }
}
export class VectorLoopUnroller extends ExpressionRewriter {
    rewrite(expr) {
        const loop = node(expr, b.LoopId);
        if (!loop || loop.type !== b.none)
            return expr;
        const header = node(loop.body, b.BlockId);
        if (header?.children.length !== 2)
            return expr;
        const counter = node(header.children[0], b.LocalSetId);
        const guard = node(header.children[1], b.IfId);
        if (!counter || counter.isTee || !guard || guard.ifFalse)
            return expr;
        const dec = node(counter.value, b.BinaryId);
        if (dec?.op !== b.SubInt32 ||
            node(dec.right, b.ConstId)?.value !== 1)
            return expr;
        const saved = node(dec.left, b.LocalSetId);
        if (!saved?.isTee ||
            saved.index === counter.index ||
            node(saved.value, b.LocalGetId)?.index !==
                counter.index ||
            node(guard.condition, b.LocalGetId)?.index !== saved.index)
            return expr;
        const work = node(guard.ifTrue, b.BlockId);
        if (!work?.children.length)
            return expr;
        const jump = node(work.children[work.children.length - 1], b.BreakId);
        if (!jump || jump.name !== loop.name || jump.condition || jump.value)
            return expr;
        const body = work.children.slice(0, -1);
        const budget = {
            nodes: 128,
            vector: false,
            writes: new Map(),
        };
        if (!body.every((x) => canCopy(x, counter.index, saved.index, budget)) ||
            !budget.vector)
            return expr;
        const m = this.module;
        const getCount = () => m.local.get(counter.index, b.i32);
        const enough = () => m.i32.ge_u(getCount(), m.i32.const(4));
        const label = loop.name + "-as-simd-bulk";
        const copies = [];
        const strides = new Map();
        while (body.length) {
            const set = node(body[body.length - 1], b.LocalSetId);
            if (!set || budget.writes.get(set.index) !== 1)
                break;
            const add = node(set.value, b.BinaryId);
            if (add?.op !== b.AddInt32 ||
                node(add.left, b.LocalGetId)?.index !== set.index)
                break;
            const step = node(add.right, b.ConstId)?.value;
            if (typeof step !== "number")
                break;
            strides.set(set.index, step);
            body.pop();
        }
        for (let i = 0; i < 4; i++) {
            const offsets = new InductionOffsets(m, strides, i);
            for (const x of body)
                copies.push(i && strides.size ? offsets.copy(x) : m.copyExpression(x));
        }
        for (const [index, stride] of strides)
            copies.push(m.local.set(index, m.i32.add(m.local.get(index, b.i32), m.i32.const(stride * 4))));
        copies.push(m.local.set(counter.index, m.i32.sub(getCount(), m.i32.const(4))), m.br(label, enough()));
        return m.block(null, [
            m.if(enough(), m.loop(label, m.block(null, copies))),
            expr,
        ]);
    }
}
