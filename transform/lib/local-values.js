import b from "assemblyscript/binaryen";
import { vectorLoopExpressions } from "./loop-constants.js";
import { ExpressionRewriter } from "./visitor.js";
const raw = b;
export const isLocalGet = (expr) => b.getExpressionId(expr) === b.LocalGetId;
export const localIndex = (expr) => b.getExpressionInfo(expr).index;
export class LocalValues extends ExpressionRewriter {
    func;
    prologue = new Set();
    initializers = new Map();
    earlyReads = new Set();
    writes = new Map();
    firstLocal;
    complete = true;
    constructor(m, func) {
        super(m);
        this.func = func;
        const { body, params } = b.getFunctionInfo(func);
        this.firstLocal = b.expandType(params).length;
        if (b.getExpressionId(body) === b.BlockId) {
            for (const child of b.getExpressionInfo(body).children) {
                const id = b.getExpressionId(child);
                if (id === b.NopId)
                    continue;
                if (id !== b.LocalSetId)
                    break;
                this.prologue.add(child);
            }
        }
        this.visit(body);
    }
    visit(expr) {
        if (!expr || !this.complete)
            return expr;
        const id = b.getExpressionId(expr);
        if (id === b.NopId || id === b.UnreachableId)
            return expr;
        if (vectorLoopExpressions.has(id) || id === b.CallId || id === b.CallIndirectId)
            return super.visit(expr);
        const { ReadsLocal, WritesLocal } = raw.SideEffects;
        const effects = raw._BinaryenExpressionGetSideEffects(expr, this.module.ptr);
        if (effects & (ReadsLocal | WritesLocal))
            this.complete = false;
        return expr;
    }
    rewrite(expr) {
        const id = b.getExpressionId(expr);
        if (id === b.LocalSetId) {
            const { index, value } = b.getExpressionInfo(expr);
            const list = this.writes.get(index);
            if (list)
                list.push(value);
            else
                this.writes.set(index, [value]);
            if (this.prologue.has(expr))
                this.initializers.set(index, value);
        }
        else if (id === b.LocalGetId) {
            const index = localIndex(expr);
            if (!this.initializers.has(index))
                this.earlyReads.add(index);
        }
        return expr;
    }
    constant(expr) {
        if (!this.complete || !isLocalGet(expr))
            return expr;
        const index = localIndex(expr);
        if (this.writes.get(index)?.length !== 1 || this.earlyReads.has(index))
            return expr;
        return this.initializers.get(index) ?? expr;
    }
}
