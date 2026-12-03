import b from "assemblyscript/binaryen";
import { integerConstantValue } from "./swar.js";
function packedBytes(value) {
    let source, budget = 64;
    const locals = new Map();
    function visit(expr) {
        if (--budget < 0)
            return;
        if (![b.UnaryId, b.LocalGetId, b.LocalSetId, b.BinaryId].includes(b.getExpressionId(expr)))
            return;
        const n = b.getExpressionInfo(expr);
        if (n.id === b.UnaryId) {
            const wrap = n;
            if (wrap.op === b.WrapInt64)
                return visit(wrap.value)?.slice(0, 4);
            return;
        }
        if (n.type !== b.i64)
            return;
        if (n.id === b.LocalGetId) {
            const index = n.index;
            if (locals.has(index))
                return locals.get(index);
            if (source !== undefined && source !== index)
                return;
            source = index;
            return [0, 1, 2, 3, 4, 5, 6, 7];
        }
        if (n.id === b.LocalSetId) {
            const set = n;
            if (!set.isTee)
                return;
            const map = visit(set.value);
            if (map)
                locals.set(set.index, map);
            return map;
        }
        if (n.id !== b.BinaryId)
            return;
        const op = n;
        const left = visit(op.left);
        if (!left)
            return;
        if (op.op === b.OrInt64 || op.op === b.XorInt64) {
            const right = visit(op.right);
            if (!right)
                return;
            return left.map((v, i) => {
                const w = right[i];
                if (v === -1)
                    return w;
                if (w === -1)
                    return v;
                if (v >= 0 && v === w)
                    return op.op === b.OrInt64 ? v : -1;
                return -2;
            });
        }
        if (b.getExpressionId(op.right) !== b.ConstId)
            return;
        const k = integerConstantValue(op.right, 64);
        if (k === null)
            return;
        if (op.op === b.AndInt64)
            return left.map((v, i) => {
                const mask = Number((k >> BigInt(i * 8)) & 255n);
                return mask === 0 ? -1 : mask === 255 ? v : -2;
            });
        if (op.op !== b.ShlInt64 && op.op !== b.ShrUInt64)
            return;
        const bits = Number(k & 63n);
        if (bits % 8)
            return;
        const delta = (op.op === b.ShlInt64 ? -bits : bits) / 8;
        return left.map((_, i) => left[i + delta] ?? -1);
    }
    const map = visit(value);
    if (source === undefined || !map || map.includes(-2))
        return;
    return { map, source, locals };
}
export function pairPackedStores(m, func, children) {
    let changed = 0;
    for (let i = 0; i + 1 < children.length; i++) {
        if (b.getExpressionId(children[i]) !== b.StoreId ||
            b.getExpressionId(children[i + 1]) !== b.StoreId)
            continue;
        const a = b.getExpressionInfo(children[i]);
        const c = b.getExpressionInfo(children[i + 1]);
        if (![4, 8].includes(a.bytes) ||
            c.bytes !== a.bytes ||
            c.offset !== a.offset + a.bytes ||
            a.isAtomic ||
            c.isAtomic)
            continue;
        if (b.getExpressionId(a.ptr) !== b.LocalGetId ||
            b.getExpressionId(c.ptr) !== b.LocalGetId)
            continue;
        const p = b.getExpressionInfo(a.ptr), q = b.getExpressionInfo(c.ptr);
        if (p.index !== q.index)
            continue;
        const left = packedBytes(a.value), right = packedBytes(c.value);
        if (!left ||
            !right ||
            left.map.length !== a.bytes ||
            right.map.length !== a.bytes ||
            [left, right].some((r) => r.locals.has(left.source) || r.locals.has(right.source)))
            continue;
        const indices = left.map.concat(right.map.map((v) => (v >= 0 ? v + 8 : v)));
        const widen = a.bytes === 8 &&
            left.source === right.source &&
            indices.every((v, i) => (i % 2 ? v === -1 : (v & 7) === i / 2 && v >= 0));
        const narrow = a.bytes === 4 && indices.every((v, i) => v === i * 2);
        if (!widen && !narrow)
            continue;
        const word = (n) => m.local.get(n, b.i64);
        const lo = m.i64x2.splat(word(left.source));
        const source = left.source === right.source
            ? lo
            : m.i64x2.replace_lane(lo, 1, word(right.source));
        const packed = widen
            ? m.i16x8.extend_low_i8x16_u(source)
            : m.i8x16.shuffle(source, m.v128.const(Array(16).fill(0)), Array.from({ length: 16 }, (_, i) => indices[i % 8]));
        const raw = b;
        const vec = raw._BinaryenFunctionAddVar(func, b.v128);
        for (const [k, s] of [a, c].entries()) {
            const v = m.local.get(vec, b.v128);
            const extract = s.bytes === 4 ? m.i32x4.extract_lane(v, k) : m.i64x2.extract_lane(v, k);
            const type = s.bytes === 4 ? b.i32 : b.i64;
            raw._BinaryenStoreSetValue(children[i + k], m.block(null, [
                ...(k === 0 ? [m.local.set(vec, packed)] : []),
                m.drop(s.value),
                extract,
            ], type));
        }
        changed++;
        i++;
    }
    return changed;
}
