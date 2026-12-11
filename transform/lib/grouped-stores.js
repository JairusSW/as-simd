import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
const raw = b;
class HoistVectorLoads extends ExpressionRewriter {
    func;
    loads = [];
    constructor(module, func) {
        super(module);
        this.func = func;
    }
    schedule(expr) {
        return this.visit(expr);
    }
    rewrite(expr) {
        if (b.getExpressionId(expr) !== b.LoadId)
            return expr;
        const local = raw._BinaryenFunctionAddVar(this.func, b.v128);
        this.loads.push(this.module.local.set(local, expr));
        return this.module.local.get(local, b.v128);
    }
}
export function groupVectorStores(m, func, body, count, savedCount, label, factor, kind, copyStore) {
    if (!m.hasMemory() ||
        m.getMemoryInfo().shared ||
        m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory))
        return 0;
    const store = b.getExpressionInfo(body[0]);
    if (store.id !== b.StoreId ||
        store.bytes !== 16 ||
        store.isAtomic ||
        store.offset !== 0 ||
        b.getExpressionType(store.value) !== b.v128)
        return 0;
    if (kind === "i16-pair") {
        const value = b.getExpressionInfo(store.value);
        if (value.id !== b.BinaryId ||
            ![b.SubVecI16x8, b.AddSatSVecI16x8].includes(value.op) ||
            b.getExpressionId(value.left) !== b.LoadId ||
            b.getExpressionId(value.right) !== b.LoadId)
            return 0;
    }
    if (kind === "bitwise" && bitwiseLoads(store.value) !== 3)
        return 0;
    const strides = new Map();
    for (const expr of body.slice(1)) {
        const set = b.getExpressionInfo(expr);
        if (set.id !== b.LocalSetId ||
            set.isTee ||
            set.index === count ||
            set.index === savedCount ||
            strides.has(set.index))
            return 0;
        const add = b.getExpressionInfo(set.value);
        if (add.id !== b.BinaryId ||
            add.op !== b.AddInt32 ||
            localIndex(add.left) !== set.index)
            return 0;
        const step = b.getExpressionInfo(add.right);
        if (step.id !== b.ConstId || step.value !== 16)
            return 0;
        strides.set(set.index, 16);
    }
    const dst = localIndex(store.ptr);
    if (dst === undefined || !strides.has(dst))
        return 0;
    const reads = new Map();
    let loadCount = 0;
    let operations = 0;
    function independent(expr) {
        const n = b.getExpressionInfo(expr);
        if (n.type !== b.v128)
            return false;
        switch (n.id) {
            case b.LoadId: {
                const load = n;
                const ptr = localIndex(load.ptr);
                if (load.isAtomic ||
                    load.bytes !== 16 ||
                    ptr === undefined ||
                    !strides.has(ptr))
                    return false;
                reads.set(ptr, Math.max(reads.get(ptr) ?? 0, load.offset >>> 0));
                loadCount++;
                return true;
            }
            case b.ConstId:
            case b.LocalGetId:
                return true;
            case b.UnaryId:
                operations++;
                return independent(n.value);
            case b.BinaryId:
            case b.SIMDShuffleId: {
                operations++;
                const pair = n;
                return independent(pair.left) && independent(pair.right);
            }
            default:
                return false;
        }
    }
    const groupLoads = kind === "loads" || kind === "loads-desc";
    if (!independent(store.value) || !reads.size ||
        (groupLoads && (loadCount < 2 || loadCount > 3 || reads.size !== loadCount)))
        return 0;
    if (factor === "auto" && operations >= loadCount)
        return 0;
    const width = factor === "auto" ? (loadCount === 3 ? 4 : 8) : factor;
    const get = (index) => m.local.get(index, b.i32);
    const getCount = () => get(count);
    const bytes = raw._BinaryenFunctionAddVar(func, b.i64);
    const limit = raw._BinaryenFunctionAddVar(func, b.i64);
    const wide = (index) => m.i64.extend_u(get(index));
    const end = (index, offset) => m.i64.add(wide(index), m.i64.add(m.local.get(bytes, b.i64), m.i64.const(offset)));
    const inside = (index, offset) => m.i64.le_u(end(index, offset), m.local.get(limit, b.i64));
    let valid = inside(dst, 0);
    for (const [src, offset] of reads) {
        valid = m.i32.and(valid, inside(src, offset));
        if (src !== dst) {
            valid = m.i32.and(valid, m.i32.or(m.i32.le_u(get(dst), get(src)), m.i64.le_u(end(src, offset), wide(dst))));
        }
    }
    const compute = [];
    const stores = [];
    const iterationLoads = [];
    for (let i = 0; i < width; ++i) {
        const operation = copyStore(body[0], strides, i);
        const value = b.getExpressionInfo(operation).value;
        if (groupLoads) {
            const schedule = new HoistVectorLoads(m, func);
            raw._BinaryenStoreSetValue(operation, schedule.schedule(value));
            iterationLoads.push(schedule.loads);
        }
        else {
            const slot = raw._BinaryenFunctionAddVar(func, b.v128);
            compute.push(m.local.set(slot, value));
            raw._BinaryenStoreSetValue(operation, m.local.get(slot, b.v128));
        }
        stores.push(operation);
    }
    if (groupLoads) {
        if (kind === "loads-desc") {
            iterationLoads.reverse();
            stores.reverse();
        }
        for (let input = 0; input < loadCount; ++input)
            for (const iteration of iterationLoads)
                compute.push(iteration[input]);
    }
    const canGroup = () => m.i32.ge_u(getCount(), m.i32.const(width));
    const counted = kind === "bitwise" || groupLoads;
    const groups = () => get(savedCount);
    const backedge = counted
        ? [m.br(label, m.local.tee(savedCount, m.i32.sub(groups(), m.i32.const(1)), b.i32))]
        : [m.local.set(count, m.i32.sub(getCount(), m.i32.const(width))), m.br(label, canGroup())];
    const advance = [...strides.keys()].map((i) => m.local.set(i, m.i32.add(get(i), m.i32.const(width * 16))));
    const loop = m.loop(label, m.block(null, [
        ...compute,
        ...stores,
        ...advance,
        ...backedge,
    ]));
    return m.if(m.i32.ge_u(getCount(), m.i32.const(counted ? 256 : width * 4)), m.block(null, [
        m.local.set(bytes, m.i64.shl(m.i64.extend_u(getCount()), m.i64.const(4))),
        m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
        m.if(valid, counted ? m.block(null, [
            m.local.set(savedCount, m.i32.shr_u(getCount(), m.i32.const(Math.log2(width)))),
            m.local.set(count, m.i32.and(getCount(), m.i32.const(width - 1))),
            loop,
        ]) : loop),
    ]));
}
function bitwiseLoads(expr) {
    const n = b.getExpressionInfo(expr);
    if (n.id === b.LoadId)
        return 1;
    if (n.id !== b.BinaryId || ![b.AndVec128, b.OrVec128, b.XorVec128, b.AndNotVec128].includes(n.op))
        return 0;
    const left = bitwiseLoads(n.left);
    const right = bitwiseLoads(n.right);
    return left && right ? left + right : 0;
}
function localIndex(expr) {
    const n = b.getExpressionInfo(expr);
    return n.id === b.LocalGetId ? n.index : undefined;
}
