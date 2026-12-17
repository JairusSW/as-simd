import b from "assemblyscript/binaryen";
import { local } from "./byte-loop.js";
import { packedWordExpressionPlan } from "./nibble-tables.js";
import { ExpressionRewriter } from "./visitor.js";
const raw = b;
const operations = new Set([b.AndInt64, b.OrInt64, b.XorInt64, b.ShlInt64, b.ShrUInt64]);
function wordLoad(expr) {
    const writes = [];
    while (b.getExpressionId(expr) === b.LocalSetId) {
        const set = b.getExpressionInfo(expr);
        if (!set.isTee || b.getExpressionType(set.value) !== b.i64)
            return;
        writes.push(set.index);
        expr = set.value;
    }
    if (b.getExpressionId(expr) !== b.LoadId)
        return;
    const load = b.getExpressionInfo(expr);
    return load.type === b.i64 && load.bytes === 8 && !load.isAtomic && local(load.ptr) !== undefined ? writes : undefined;
}
class CaptureWord extends ExpressionRewriter {
    captures;
    stores;
    constructor(m, captures, stores) {
        super(m);
        this.captures = captures;
        this.stores = stores;
    }
    replace(expr) {
        return this.visit(expr);
    }
    rewrite(expr) {
        const slot = this.captures.get(expr);
        if (slot !== undefined)
            return this.module.local.tee(slot, expr, b.i64);
        const result = this.stores.get(expr);
        if (result !== undefined) {
            const store = b.getExpressionInfo(expr);
            raw._BinaryenStoreSetValue(expr, this.module.block(null, [
                this.module.drop(store.value), result,
            ], b.i64));
        }
        return expr;
    }
}
export class PackedByteStores extends ExpressionRewriter {
    foldAccumulates;
    rewrites = 0;
    rewrittenFunctions = new Set();
    constructor(m, foldAccumulates = false) {
        super(m);
        this.foldAccumulates = foldAccumulates;
    }
    rewrite(expr) {
        if (b.getExpressionId(expr) !== b.BlockId)
            return expr;
        const { children } = b.getExpressionInfo(expr);
        if (!children.some(child => b.getExpressionId(child) === b.StoreId))
            return expr;
        const m = this.module;
        const values = new Map();
        const anchors = [];
        const candidates = [];
        const anchor = (expr) => {
            const input = m.local.get(anchors.length, b.i64);
            anchors.push(expr);
            return input;
        };
        const loadAnchor = (expr) => {
            if (!expr || b.getExpressionId(expr) !== b.LocalGetId)
                return false;
            const { index } = b.getExpressionInfo(expr);
            return b.getExpressionId(anchors[index]) === b.LoadId;
        };
        let budget = 0;
        const value = (expr) => {
            if (--budget < 0 || b.getExpressionType(expr) !== b.i64)
                return 0;
            switch (b.getExpressionId(expr)) {
                case b.ConstId: return m.copyExpression(expr);
                case b.LocalGetId: return values.get(b.getExpressionInfo(expr).index) ?? 0;
                case b.LoadId: return this.foldAccumulates && wordLoad(expr) ? anchor(expr) : 0;
                case b.LocalSetId: {
                    const set = b.getExpressionInfo(expr);
                    const result = value(set.value);
                    if (result)
                        values.set(set.index, result);
                    else
                        values.delete(set.index);
                    return result;
                }
                case b.BinaryId: {
                    const { left, right, op } = b.getExpressionInfo(expr);
                    if (!operations.has(op))
                        return 0;
                    const leftLoad = op === b.XorInt64 ? wordLoad(left) : undefined;
                    const rightLoad = leftLoad && wordLoad(right);
                    if (leftLoad && rightLoad) {
                        for (const id of [...leftLoad, ...rightLoad])
                            values.delete(id);
                        return anchor(expr);
                    }
                    const a = value(left);
                    const d = a && value(right);
                    if (this.foldAccumulates && op === b.XorInt64 && loadAnchor(a) && loadAnchor(d))
                        return anchor(expr);
                    return d ? raw._BinaryenBinary(m.ptr, op, a, d) : 0;
                }
                default: return 0;
            }
        };
        const affine = (expr) => {
            const plan = packedWordExpressionPlan(expr);
            if (!plan || plan.input >= anchors.length)
                return;
            return load => plan.emit(m, this.currentFunction, () => load(plan.input));
        };
        const accumulate = (expr) => {
            const terms = [];
            const append = (term, depth) => {
                if (depth < 3 && b.getExpressionId(term) === b.BinaryId) {
                    const { op, left, right } = b.getExpressionInfo(term);
                    if (op === b.XorInt64) {
                        append(left, depth + 1);
                        append(right, depth + 1);
                        return;
                    }
                }
                terms.push(term);
            };
            append(expr, 0);
            if (terms.length < 2)
                return;
            for (const [i, term] of terms.entries()) {
                if (b.getExpressionId(term) !== b.LocalGetId)
                    continue;
                const { index } = b.getExpressionInfo(term);
                const map = affine(terms.filter((_, j) => i !== j)
                    .reduce((a, d) => m.i64.xor(a, d)));
                if (map)
                    return load => m.i64.xor(load(index), map(load));
            }
            return undefined;
        };
        for (const child of children) {
            budget = 128;
            const kind = b.getExpressionId(child);
            if (kind === b.NopId)
                continue;
            if (kind === b.LocalSetId) {
                const set = b.getExpressionInfo(child);
                const result = value(set.value);
                if (result) {
                    values.set(set.index, result);
                    continue;
                }
            }
            else if (kind === b.StoreId) {
                const store = b.getExpressionInfo(child);
                if (store.bytes === 8 && !store.isAtomic && local(store.ptr) !== undefined) {
                    const mapped = value(store.value);
                    if (mapped) {
                        const emit = affine(mapped) ?? (this.foldAccumulates ? accumulate(mapped) : undefined);
                        if (emit)
                            candidates.push({ expr: child, emit });
                        continue;
                    }
                }
            }
            values.clear();
        }
        if (candidates.length < 2)
            return expr;
        const captures = new Map();
        const stores = new Map();
        const capture = (input) => {
            const expr = anchors[input];
            let slot = captures.get(expr);
            if (slot === undefined) {
                slot = raw._BinaryenFunctionAddVar(this.currentFunction, b.i64);
                captures.set(expr, slot);
            }
            return m.local.get(slot, b.i64);
        };
        for (const { expr: store, emit } of candidates)
            stores.set(store, emit(capture));
        this.rewrites += candidates.length;
        this.rewrittenFunctions.add(this.currentFunction);
        return new CaptureWord(m, captures, stores).replace(expr);
    }
}
