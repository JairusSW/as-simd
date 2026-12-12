import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
const node = (expr, kind) => expr && b.getExpressionId(expr) === kind ? b.getExpressionInfo(expr) : undefined;
const constant = (expr) => node(expr, b.ConstId)?.value;
const local = (expr) => node(expr, b.LocalGetId)?.index;
const roundOperations = new Set([
    b.BlockId, b.IfId, b.LocalSetId, b.LocalGetId, b.ConstId, b.UnaryId, b.BinaryId,
    b.SIMDShiftId, b.SIMDShuffleId, b.SIMDTernaryId, b.DropId,
]);
class RoundPhase extends ExpressionRewriter {
    counter;
    phase;
    valid = true;
    tests = 0;
    vectors = 0;
    constructor(module, counter, phase) {
        super(module);
        this.counter = counter;
        this.phase = phase;
    }
    copy(expr) {
        return this.visit(this.module.copyExpression(expr));
    }
    rewrite(expr) {
        const kind = b.getExpressionId(expr);
        if (!roundOperations.has(kind) ||
            (kind === b.BlockId && b.getExpressionInfo(expr).name) ||
            (kind === b.LocalSetId && b.getExpressionInfo(expr).index === this.counter))
            this.valid = false;
        if (kind === b.SIMDShuffleId)
            this.vectors++;
        if (kind === b.BinaryId) {
            const { op, left, right } = b.getExpressionInfo(expr);
            if (op === b.AndInt32 &&
                ((local(left) === this.counter && constant(right) === 1) ||
                    (local(right) === this.counter && constant(left) === 1))) {
                this.tests++;
                return this.module.i32.const(this.phase);
            }
        }
        return expr;
    }
}
export function pairAlternatingRounds(m, expr) {
    const loop = node(expr, b.LoopId);
    const guard = loop && node(loop.body, b.IfId);
    const range = guard && node(guard.condition, b.BinaryId);
    if (!loop || !guard || guard.ifFalse || !range ||
        (range.op !== b.LtSInt32 && range.op !== b.LtUInt32))
        return expr;
    const counter = local(range.left);
    const end = constant(range.right);
    if (counter === undefined || typeof end !== "number" || end < 4 || end > 64)
        return expr;
    const body = node(guard.ifTrue, b.BlockId);
    if (!body || body.name || body.children.length < 3)
        return expr;
    const jump = node(body.children.at(-1), b.BreakId);
    const update = node(body.children.at(-2), b.LocalSetId);
    const step = update && node(update.value, b.BinaryId);
    if (!jump || jump.name !== loop.name || jump.condition || jump.value ||
        update?.index !== counter || update.isTee || step?.op !== b.AddInt32 ||
        local(step.left) !== counter || constant(step.right) !== 1)
        return expr;
    const work = body.children.slice(0, -2);
    const even = new RoundPhase(m, counter, 0);
    const first = work.map(child => even.copy(child));
    if (!even.valid || !even.tests || even.vectors < 2 || even.expressions > 160)
        return expr;
    const odd = new RoundPhase(m, counter, 1);
    const second = work.map(child => odd.copy(child));
    const get = () => m.local.get(counter, b.i32);
    const enough = range.op === b.LtSInt32 ? m.i32.lt_s(get(), m.i32.const(end - 1)) :
        m.i32.lt_u(get(), m.i32.const(end - 1));
    const name = loop.name + "-paired-rounds";
    const pair = m.loop(name, m.if(enough, m.block(null, [
        ...first, m.copyExpression(body.children.at(-2)),
        ...second, m.copyExpression(body.children.at(-2)),
        m.br(name),
    ])));
    const startsEven = m.i32.eqz(m.i32.and(get(), m.i32.const(1)));
    if ((end & 1) === 0)
        return m.if(startsEven, pair, expr);
    return m.block(null, [m.if(startsEven, pair), expr]);
}
