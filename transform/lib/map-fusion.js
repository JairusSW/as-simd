import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { ExpressionRewriter } from "./visitor.js";
function node(expr, id) {
    return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) : undefined;
}
function vectorLoad(value) {
    let load;
    function pure(expr) {
        const n = b.getExpressionInfo(expr);
        if (n.id === b.ConstId)
            return true;
        if (n.type !== b.v128)
            return false;
        switch (n.id) {
            case b.LocalGetId:
                return true;
            case b.LoadId: {
                const input = n;
                if (load || input.isAtomic || input.bytes !== 16 || input.offset)
                    return false;
                load = input;
                return true;
            }
            case b.UnaryId:
                return pure(n.value);
            case b.BinaryId:
            case b.SIMDShuffleId: {
                const pair = n;
                return pure(pair.left) && pure(pair.right);
            }
            default:
                return false;
        }
    }
    return pure(value) ? load : undefined;
}
function scale(expr, index) {
    const shift = binary(expr, b.ShlInt32);
    return !!shift && local(shift.left) === index && constant(shift.right, 4);
}
function mapLoop(init, expr) {
    const zero = node(init, b.LocalSetId);
    const loop = node(expr, b.LoopId);
    if (!zero || zero.isTee || !constant(zero.value, 0) || !loop)
        return;
    const index = zero.index;
    const guard = node(loop.body, b.IfId);
    if (!guard || guard.ifFalse)
        return;
    const bound = binary(guard.condition, b.LtUInt32);
    if (!bound || local(bound.left) !== index)
        return;
    const blocks = local(bound.right);
    if (blocks === undefined)
        return;
    const body = node(guard.ifTrue, b.BlockId);
    if (body?.children.length !== 3)
        return;
    const [write, increment, jump] = body.children;
    const next = node(increment, b.LocalSetId);
    const add = next && binary(next.value, b.AddInt32);
    const back = node(jump, b.BreakId);
    if (!next || next.isTee || next.index !== index || !add || local(add.left) !== index ||
        !constant(add.right, 1) || back?.name !== loop.name || back.value || back.condition)
        return;
    const store = node(write, b.StoreId);
    if (!store || store.isAtomic || store.bytes !== 16 || store.offset)
        return;
    const address = binary(store.ptr, b.AddInt32);
    if (!address)
        return;
    const dst = local(address.left);
    const offset = node(address.right, b.LocalSetId);
    if (dst === undefined || (offset ? !offset.isTee || !scale(offset.value, index) : !scale(address.right, index)))
        return;
    const load = vectorLoad(store.value);
    const read = load && binary(load.ptr, b.AddInt32);
    if (!read)
        return;
    const src = local(read.left);
    if (src === undefined || (offset ? local(read.right) !== offset.index : !scale(read.right, index)))
        return;
    return { label: loop.name, blocks, src, dst, index, offset: offset?.index, value: store.value };
}
class SubstituteLoad extends ExpressionRewriter {
    replace(value, privateLoad) {
        this.replacement = privateLoad;
        return this.visit(this.module.copyExpression(value));
    }
    replacement = 0;
    rewrite(expr) {
        return b.getExpressionId(expr) === b.LoadId ? this.replacement : expr;
    }
}
export class VectorMapFusion extends ExpressionRewriter {
    rewrites = 0;
    rewrite(expr) {
        const block = node(expr, b.BlockId);
        if (!block || block.children.length < 4)
            return expr;
        const { children } = block;
        const merged = [];
        for (let i = 0; i < children.length; ++i) {
            const first = mapLoop(children[i], children[i + 1]);
            const second = first && mapLoop(children[i + 2], children[i + 3]);
            if (!first || !second || first.blocks !== second.blocks || first.dst !== second.dst || second.src !== first.dst) {
                merged.push(children[i]);
                continue;
            }
            const { src, dst, blocks } = first;
            const indices = new Set([first.index, second.index]);
            const offsets = [first.offset, second.offset].filter((n) => n !== undefined);
            if ([...indices, ...offsets].some(n => n === src || n === dst || n === blocks) ||
                offsets.some(n => indices.has(n))) {
                merged.push(children[i]);
                continue;
            }
            merged.push(this.fuse(first, second, indices, new Set(offsets), children.slice(i, i + 4)));
            this.rewrites++;
            i += 3;
        }
        return merged.length === children.length ? expr : this.module.block(block.name, merged, block.type);
    }
    fuse(first, second, indices, offsets, original) {
        const m = this.module;
        const { src, dst, blocks } = first;
        const api = b;
        const slot = (type) => api._BinaryenFunctionAddVar(this.currentFunction, type);
        const [input, output, remaining, saved] = Array.from({ length: 4 }, () => slot(b.i32));
        const span = slot(b.i64), capacity = slot(b.i64);
        const c = (n) => m.i32.const(n);
        const get = (n) => m.local.get(n, b.i32);
        const extend = (n) => m.i64.extend_u(get(n));
        const end = (n) => m.i64.add(extend(n), m.local.get(span, b.i64));
        const fits = (n) => m.i64.le_u(end(n), m.local.get(capacity, b.i64));
        const independent = m.i32.or(m.i32.le_u(get(dst), get(src)), m.i64.le_u(end(src), extend(dst)));
        const substitute = new SubstituteLoad(m);
        const left = substitute.replace(first.value, m.v128.load(0, 1, get(input)));
        const value = substitute.replace(second.value, left);
        const label = first.label + "-as-simd-fused-map";
        const loop = m.loop(label, m.block(null, [
            m.local.set(remaining, m.i32.sub(m.local.tee(saved, get(remaining), b.i32), c(1))),
            m.if(get(saved), m.block(null, [
                m.v128.store(0, 1, get(output), value),
                m.local.set(input, m.i32.add(get(input), c(16))),
                m.local.set(output, m.i32.add(get(output), c(16))),
                m.br(label),
            ])),
        ]));
        const fast = m.block(null, [
            m.local.set(input, get(src)), m.local.set(output, get(dst)), m.local.set(remaining, get(blocks)), loop,
            ...[...indices].map(n => m.local.set(n, get(blocks))),
            ...[...offsets].map(n => m.local.set(n, m.i32.shl(m.i32.sub(get(blocks), c(1)), c(4)))),
        ]);
        const guard = m.if(m.i32.ge_u(get(blocks), c(8)), m.block(null, [
            m.local.set(span, m.i64.shl(extend(blocks), m.i64.const(4))),
            m.local.set(capacity, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
            m.i32.and(m.i32.and(fits(src), fits(dst)), independent),
        ], b.i32), c(0));
        return m.if(guard, fast, m.block(null, original));
    }
}
