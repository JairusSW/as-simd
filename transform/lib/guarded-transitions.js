import b from "assemblyscript/binaryen";
import { vectorLoopExpressions } from "./loop-constants.js";
import { ExpressionRewriter } from "./visitor.js";
function as(expr, id) {
    return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) : undefined;
}
const local = (expr) => as(expr, b.LocalGetId)?.index;
function zero(expr) {
    return as(expr, b.ConstId)?.value === 0;
}
function invertedLocal(expr) {
    const unary = as(expr, b.UnaryId);
    return unary?.op === b.EqZInt32 ? local(unary.value) : undefined;
}
function update(expr) {
    const write = as(expr, b.LocalSetId);
    const branch = write && !write.isTee ? as(write.value, b.IfId) : undefined;
    if (!write || !branch || branch.type !== b.v128)
        return;
    return { branch, expr: write.value, index: write.index };
}
function carryVector(expr, index) {
    const merge = as(expr, b.BinaryId);
    if (merge?.op !== b.OrVec128 || local(merge.left) !== index)
        return;
    const subtract = as(merge.right, b.BinaryId);
    if (subtract?.op !== b.SubSatUVecI8x16)
        return;
    const mask = as(subtract.right, b.ConstId)?.value;
    if (!Array.isArray(mask) || !mask.every(byte => byte >= 127))
        return;
    return local(subtract.left);
}
function asciiFacts(expr, facts) {
    const test = as(expr, b.BinaryId);
    if (test?.op === b.AndInt32) {
        asciiFacts(test.left, facts);
        asciiFacts(test.right, facts);
        return;
    }
    const tee = as(expr, b.LocalSetId);
    const compare = tee?.isTee ? as(tee.value, b.BinaryId) : undefined;
    if (compare?.op !== b.NeInt32)
        return;
    const mask = as(zero(compare.right) ? compare.left :
        zero(compare.left) ? compare.right : 0, b.UnaryId);
    if (mask?.op !== b.BitmaskVecI8x16)
        return;
    const capture = as(mask.value, b.LocalSetId);
    if (capture?.isTee)
        facts.set(tee.index, capture.index);
}
class Writes extends ExpressionRewriter {
    counts = new Map();
    complete = true;
    inspect(expr) {
        this.counts.clear();
        this.complete = true;
        this.visit(expr);
        return this.complete;
    }
    visit(expr) {
        if (!expr || !this.complete)
            return expr;
        if (!vectorLoopExpressions.has(b.getExpressionId(expr))) {
            this.complete = false;
            return expr;
        }
        return super.visit(expr);
    }
    rewrite(expr) {
        const write = as(expr, b.LocalSetId);
        if (write)
            this.counts.set(write.index, (this.counts.get(write.index) ?? 0) + 1);
        return expr;
    }
}
const raw = b;
export class GuardedTransitions extends ExpressionRewriter {
    rewrites = 0;
    rewrite(expr) {
        const block = as(expr, b.BlockId);
        if (!block || !block.children.some((stmt, i) => i + 1 < block.children.length && update(stmt) && update(block.children[i + 1])))
            return expr;
        const children = block.children;
        const writes = new Writes(this.module);
        const facts = new Map();
        const incoming = new Map();
        for (let i = 0; i < children.length; i++) {
            const stmt = children[i];
            if (i + 1 < children.length) {
                const previous = update(stmt);
                const next = previous && update(children[i + 1]);
                const condition = next && local(next.branch.condition);
                if (previous && next && previous.index === next.index && condition !== undefined &&
                    local(next.branch.ifFalse) === next.index) {
                    const a = previous.branch.condition;
                    const pair = as(a, b.BinaryId);
                    const dirty = pair?.op === b.AndInt32 ? local(pair.left) : undefined;
                    const carryOnTrue = local(previous.branch.ifFalse) === previous.index;
                    const carryOnFalse = local(previous.branch.ifTrue) === previous.index;
                    const data = carryOnTrue ? carryVector(previous.branch.ifTrue, previous.index) : undefined;
                    const zeroCarry = dirty !== undefined && data !== undefined &&
                        data !== previous.index && facts.get(dirty) === data &&
                        invertedLocal(pair.right) === condition;
                    const carry = zeroCarry || (carryOnTrue && invertedLocal(a) === condition)
                        ? previous.branch.ifTrue
                        : carryOnFalse && local(a) === condition ? previous.branch.ifFalse : 0;
                    if (carry && (zeroCarry || (writes.inspect(carry) && !writes.counts.has(condition)))) {
                        raw._BinaryenIfSetIfFalse(next.expr, carry);
                        raw._BinaryenBlockSetChildAt(expr, i, this.module.nop());
                        this.rewrites++;
                    }
                }
            }
            if (!writes.inspect(stmt)) {
                facts.clear();
                continue;
            }
            for (const [test, vec] of facts)
                if (writes.counts.has(test) || writes.counts.has(vec))
                    facts.delete(test);
            const gate = as(stmt, b.IfId);
            if (!gate)
                continue;
            incoming.clear();
            asciiFacts(gate.condition, incoming);
            for (const [test, vec] of incoming)
                if (writes.counts.get(test) === 1 && writes.counts.get(vec) === 1)
                    facts.set(test, vec);
        }
        return expr;
    }
}
