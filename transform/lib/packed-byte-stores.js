import b from "assemblyscript/binaryen";
import { local } from "./byte-loop.js";
import { nibbleTableExpressionPlan, packedWordExpressionPlan } from "./nibble-tables.js";
import { ExpressionRewriter } from "./visitor.js";
const raw = b;
const wordOps = new Set([b.AndInt64, b.OrInt64, b.XorInt64, b.ShlInt64, b.ShrUInt64]);
const vectorOps = new Set([b.AndVec128, b.OrVec128, b.XorVec128, b.AddVecI8x16]);
const vectorShifts = new Set([b.ShlVecI64x2, b.ShrUVecI64x2, b.ShlVecI8x16, b.ShrUVecI8x16, b.ShrSVecI8x16]);
function packedLoad(expr, type, bytes) {
    const writes = [];
    while (b.getExpressionId(expr) === b.LocalSetId) {
        const set = b.getExpressionInfo(expr);
        if (!set.isTee || b.getExpressionType(set.value) !== type)
            return;
        writes.push(set.index);
        expr = set.value;
    }
    if (b.getExpressionId(expr) !== b.LoadId)
        return;
    const load = b.getExpressionInfo(expr);
    return load.type === type && load.bytes === bytes && !load.isAtomic && local(load.ptr) !== undefined ? writes : undefined;
}
class CapturePackedValue extends ExpressionRewriter {
    captures;
    stores;
    type;
    constructor(m, captures, stores, type) {
        super(m);
        this.captures = captures;
        this.stores = stores;
        this.type = type;
    }
    replace(expr) {
        return this.visit(expr);
    }
    rewrite(expr) {
        const slot = this.captures.get(expr);
        if (slot !== undefined)
            return this.module.local.tee(slot, expr, this.type);
        const result = this.stores.get(expr);
        if (result !== undefined) {
            const store = b.getExpressionInfo(expr);
            raw._BinaryenStoreSetValue(expr, this.module.block(null, [
                this.module.drop(store.value), result,
            ], this.type));
        }
        return expr;
    }
}
export class PackedByteStores extends ExpressionRewriter {
    foldAccumulates;
    native;
    rewrites = 0;
    rewrittenFunctions = new Set();
    constructor(m, foldAccumulates = false, native = false) {
        super(m);
        this.foldAccumulates = foldAccumulates;
        this.native = native;
    }
    rewrite(expr) {
        if (b.getExpressionId(expr) !== b.BlockId)
            return expr;
        const { children } = b.getExpressionInfo(expr);
        if (!children.some(child => b.getExpressionId(child) === b.StoreId))
            return expr;
        const m = this.module;
        const type = this.native ? b.v128 : b.i64;
        const bytes = this.native ? 16 : 8;
        const xorOp = this.native ? b.XorVec128 : b.XorInt64;
        const xor = this.native ? m.v128.xor : m.i64.xor;
        const operations = this.native ? vectorOps : wordOps;
        const planMap = this.native ? nibbleTableExpressionPlan : packedWordExpressionPlan;
        const values = new Map();
        const anchors = [];
        const candidates = [];
        const anchor = (expr) => {
            const input = m.local.get(anchors.length, type);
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
            const kind = b.getExpressionId(expr);
            if (--budget < 0 || (kind !== b.LocalSetId && b.getExpressionType(expr) !== type))
                return 0;
            switch (kind) {
                case b.ConstId: return m.copyExpression(expr);
                case b.LocalGetId: return values.get(b.getExpressionInfo(expr).index) ?? 0;
                case b.LoadId: return this.foldAccumulates && packedLoad(expr, type, bytes) ? anchor(expr) : 0;
                case b.LocalSetId: {
                    const set = b.getExpressionInfo(expr);
                    const result = value(set.value);
                    if (result)
                        values.set(set.index, result);
                    else
                        values.delete(set.index);
                    return result;
                }
                case b.BlockId: {
                    if (!this.native)
                        return 0;
                    const { children } = b.getExpressionInfo(expr);
                    for (const child of children.slice(0, -1)) {
                        const kind = b.getExpressionId(child);
                        if (kind !== b.NopId && (kind !== b.LocalSetId || !value(child)))
                            return 0;
                    }
                    return children.length ? value(children.at(-1)) : 0;
                }
                case b.BinaryId: {
                    const { left, right, op } = b.getExpressionInfo(expr);
                    if (!operations.has(op))
                        return 0;
                    const leftLoad = op === xorOp ? packedLoad(left, type, bytes) : undefined;
                    const rightLoad = leftLoad && packedLoad(right, type, bytes);
                    if (leftLoad && rightLoad) {
                        for (const id of [...leftLoad, ...rightLoad])
                            values.delete(id);
                        return anchor(expr);
                    }
                    const a = value(left);
                    const d = a && value(right);
                    if (this.foldAccumulates && op === xorOp && loadAnchor(a) && loadAnchor(d))
                        return anchor(expr);
                    return d ? raw._BinaryenBinary(m.ptr, op, a, d) : 0;
                }
                case b.SIMDShiftId: {
                    const { op, vec, shift } = b.getExpressionInfo(expr);
                    if (!vectorShifts.has(op) || b.getExpressionId(shift) !== b.ConstId)
                        return 0;
                    const vector = value(vec);
                    return vector ? raw._BinaryenSIMDShift(m.ptr, op, vector, m.copyExpression(shift)) : 0;
                }
                case b.UnaryId: {
                    const node = b.getExpressionInfo(expr);
                    return node.op === b.SplatVecI8x16 && b.getExpressionId(node.value) === b.ConstId ? m.copyExpression(expr) : 0;
                }
                default: return 0;
            }
        };
        const affine = (expr) => {
            const plan = planMap(expr);
            if (!plan || plan.input >= anchors.length)
                return;
            return load => plan.emit(m, this.currentFunction, () => load(plan.input));
        };
        const accumulate = (expr) => {
            const terms = [];
            const append = (term, depth) => {
                if (depth < 3 && b.getExpressionId(term) === b.BinaryId) {
                    const { op, left, right } = b.getExpressionInfo(term);
                    if (op === xorOp) {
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
                    .reduce((a, d) => xor(a, d)));
                if (map)
                    return load => xor(load(index), map(load));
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
                if (store.bytes === bytes && !store.isAtomic && local(store.ptr) !== undefined) {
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
        if (candidates.length < (this.native ? 1 : 2))
            return expr;
        const captures = new Map();
        const stores = new Map();
        const capture = (input) => {
            const expr = anchors[input];
            let slot = captures.get(expr);
            if (slot === undefined) {
                slot = raw._BinaryenFunctionAddVar(this.currentFunction, type);
                captures.set(expr, slot);
            }
            return m.local.get(slot, type);
        };
        for (const { expr: store, emit } of candidates)
            stores.set(store, emit(capture));
        this.rewrites += candidates.length;
        this.rewrittenFunctions.add(this.currentFunction);
        return new CapturePackedValue(m, captures, stores, type).replace(expr);
    }
}
