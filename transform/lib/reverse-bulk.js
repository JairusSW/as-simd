import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { fillPattern, invariantPattern, patternFillMinimum, uniformByte } from "./pattern-fill.js";
function info(expr, kind) {
    if (!expr || b.getExpressionId(expr) !== kind)
        return;
    return b.getExpressionInfo(expr);
}
function decrement(expr, index, amount) {
    const dec = binary(expr, b.SubInt32);
    return !!dec && local(dec.left) === index && constant(dec.right, amount);
}
function postDecrement(header, guard) {
    if (header.children.length !== 2)
        return;
    const write = info(header.children[0], b.LocalSetId);
    if (!write || write.isTee)
        return;
    const dec = binary(write.value, b.SubInt32);
    if (!dec || !constant(dec.right, 1))
        return;
    const saved = info(dec.left, b.LocalSetId);
    if (!saved?.isTee || saved.index === write.index || local(saved.value) !== write.index ||
        local(guard.condition) !== saved.index)
        return;
    return { count: write.index, saved: saved.index };
}
function indexedAddress(ptr, matchesOffset) {
    const sum = binary(ptr, b.AddInt32);
    if (!sum)
        return;
    const left = local(sum.left);
    if (left !== undefined && matchesOffset(sum.right))
        return { base: left, offset: sum.right };
    const right = local(sum.right);
    if (right !== undefined && matchesOffset(sum.left))
        return { base: right, offset: sum.left };
    return undefined;
}
function shiftedCount(expr, count, post) {
    const shift = binary(expr, b.ShlInt32);
    if (!shift || !constant(shift.right, 4))
        return false;
    if (post)
        return local(shift.left) === count;
    const tee = info(shift.left, b.LocalSetId);
    return !!tee?.isTee && tee.index === count && decrement(tee.value, count, 1);
}
function cursor(ptr) {
    const tee = info(ptr, b.LocalSetId);
    if (tee?.isTee && decrement(tee.value, tee.index, 16))
        return tee.index;
    return undefined;
}
export function bulkReverseVectorMemory(m, expr, simple, patternFunc) {
    if (!(m.getFeatures() & b.Features.BulkMemory) ||
        (m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory)) ||
        !m.hasMemory() || m.getMemoryInfo().shared)
        return expr;
    const loop = info(expr, b.LoopId);
    if (!loop || loop.type !== b.none)
        return expr;
    const header = info(loop.body, b.BlockId);
    const guard = info(header?.children[1] ?? loop.body, b.IfId);
    if (!guard || guard.ifFalse)
        return expr;
    const post = header && postDecrement(header, guard);
    if (header && !post)
        return expr;
    const nonzero = !post && binary(guard.condition, b.NeInt32);
    const count = post?.count ??
        (nonzero && constant(nonzero.right, 0) ? local(nonzero.left) : local(guard.condition));
    if (count === undefined)
        return expr;
    const work = info(guard.ifTrue, b.BlockId);
    if (work?.children.length !== 2)
        return expr;
    const [write, jump] = work.children;
    const back = info(jump, b.BreakId);
    const store = info(write, b.StoreId);
    if (!back || back.name !== loop.name || back.condition || back.value ||
        !store || store.bytes !== 16 || store.offset || store.isAtomic)
        return expr;
    const load = info(store.value, b.LoadId);
    if (load && (load.bytes !== 16 || load.offset || load.isAtomic))
        return expr;
    const index = indexedAddress(store.ptr, offset => {
        const tee = info(offset, b.LocalSetId);
        return shiftedCount(tee?.isTee ? tee.value : offset, count, !!post);
    });
    let dst, src, tmp;
    if (index) {
        dst = index.base;
        const tee = info(index.offset, b.LocalSetId);
        if (tee?.isTee)
            tmp = tee.index;
        if (load) {
            const address = indexedAddress(load.ptr, offset => (tmp !== undefined && local(offset) === tmp) || shiftedCount(offset, count, true));
            if (!address)
                return expr;
            src = address.base;
        }
    }
    else if (post) {
        dst = cursor(store.ptr);
        if (load) {
            src = cursor(load.ptr);
            if (src === undefined || src === dst)
                return expr;
        }
    }
    const writes = new Set(post ? [count, post.saved] : [count]);
    if (tmp !== undefined) {
        if (writes.has(tmp))
            return expr;
        writes.add(tmp);
    }
    if (dst === undefined || writes.has(dst) || (src !== undefined && writes.has(src)))
        return expr;
    const i = m.i32, w = m.i64;
    const get = (slot) => m.local.get(slot, b.i32);
    const length = () => i.shl(get(count), i.const(4));
    const start = (slot) => index ? get(slot) : i.sub(get(slot), length());
    const limit = () => w.shl(w.extend_u(m.memory.size()), w.const(16));
    const fits = (slot) => index
        ? w.le_u(w.add(w.extend_u(get(slot)), w.extend_u(length())), limit())
        : i.and(i.ge_u(get(slot), length()), w.le_u(w.extend_u(get(slot)), limit()));
    let valid = fits(dst);
    let bulk;
    let minimum = 64;
    if (src !== undefined) {
        if (!simple)
            return expr;
        valid = i.and(valid, i.and(fits(src), i.or(i.ge_u(start(dst), start(src)), i.ge_u(i.sub(start(src), start(dst)), length()))));
        bulk = m.memory.copy(start(dst), start(src), length());
    }
    else {
        if (!index)
            writes.add(dst);
        const byte = uniformByte(m, store.value, writes);
        if (byte !== undefined) {
            if (!simple)
                return expr;
            bulk = m.memory.fill(start(dst), byte, length());
        }
        else if (patternFunc && invariantPattern(store.value, writes)) {
            minimum = patternFillMinimum / 16;
            bulk = fillPattern(m, patternFunc, loop.name + "-reverse-pattern-fill", () => start(dst), length, store.value);
        }
        else
            return expr;
    }
    const updates = index ? (tmp === undefined ? [] : [m.local.set(tmp, i.const(0))]) :
        [m.local.set(dst, start(dst)), ...(src === undefined ? [] : [m.local.set(src, start(src))])];
    const eligible = i.and(i.ge_u(get(count), i.const(minimum)), i.le_u(get(count), i.const(0x0fffffff)));
    return m.block(null, [
        m.if(m.if(eligible, valid, i.const(0)), m.block(null, [bulk, ...updates, m.local.set(count, i.const(0))])),
        expr,
    ]);
}
