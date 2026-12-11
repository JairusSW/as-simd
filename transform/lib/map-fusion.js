import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { simdTarget, targetScheduleEnabled } from "./target.js";
import { ExpressionRewriter } from "./visitor.js";
function node(expr, id) {
    return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) : undefined;
}
function vectorInputs(value) {
    const loads = [];
    const reads = new Set();
    function pure(expr) {
        const n = b.getExpressionInfo(expr);
        if (n.id === b.ConstId)
            return true;
        if (n.type !== b.v128)
            return false;
        switch (n.id) {
            case b.LocalGetId:
                reads.add(n.index);
                return true;
            case b.LoadId: {
                const input = n;
                if (loads.length >= 2 || input.isAtomic || input.bytes !== 16 || input.offset)
                    return false;
                loads.push(input);
                return true;
            }
            case b.UnaryId:
                return pure(n.value);
            case b.SIMDShiftId: {
                const shift = n;
                return b.getExpressionId(shift.shift) === b.ConstId && pure(shift.vec);
            }
            case b.BinaryId:
            case b.SIMDShuffleId: {
                const pair = n;
                return pure(pair.left) && pure(pair.right);
            }
            default:
                return false;
        }
    }
    return pure(value) && loads.length ? { loads, reads } : undefined;
}
function scale(expr, index) {
    const shift = binary(expr, b.ShlInt32);
    return !!shift && local(shift.left) === index && constant(shift.right, 4);
}
function countedLoop(init, expr) {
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
    return { label: loop.name, blocks, index, write };
}
function mapLoop(init, expr) {
    const loop = countedLoop(init, expr);
    if (!loop)
        return;
    const { write, index } = loop;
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
    const inputs = vectorInputs(store.value);
    if (!inputs)
        return;
    const sources = [];
    for (const load of inputs.loads) {
        const read = binary(load.ptr, b.AddInt32);
        if (!read)
            return;
        const src = local(read.left);
        if (src === undefined || (offset ? local(read.right) !== offset.index : !scale(read.right, index)))
            return;
        sources.push(src);
    }
    return { ...loop, sources, dst, offset: offset?.index, value: store.value, reads: inputs.reads };
}
function countPredicate(value, accumulator) {
    const add = binary(value, b.AddInt32);
    if (!add)
        return;
    const delta = local(add.left) === accumulator ? add.right :
        local(add.right) === accumulator ? add.left : 0;
    const count = node(delta, b.UnaryId);
    if (count?.op !== b.PopcntInt32)
        return;
    const mask = node(count.value, b.UnaryId);
    if (mask && [b.BitmaskVecI8x16, b.BitmaskVecI16x8,
        b.BitmaskVecI32x4, b.BitmaskVecI64x2].includes(mask.op))
        return mask;
    return undefined;
}
function reductionLoop(seed, init, expr, dst, allowCount) {
    const loop = countedLoop(init, expr);
    const initial = node(seed, b.LocalSetId);
    if (!loop || !initial || initial.isTee)
        return;
    const type = b.getExpressionType(initial.value);
    const count = type === b.i32 && allowCount;
    if (type !== b.v128 && !count)
        return;
    if (!node(initial.value, b.ConstId)) {
        const literal = node(initial.value, b.UnaryId);
        if (count || !literal || ![b.SplatVecI8x16, b.SplatVecI16x8, b.SplatVecI32x4,
            b.SplatVecI64x2, b.SplatVecF32x4, b.SplatVecF64x2].includes(literal.op) ||
            !node(literal.value, b.ConstId))
            return;
    }
    const update = node(loop.write, b.LocalSetId);
    if (!update || update.isTee || update.index !== initial.index || b.getExpressionType(update.value) !== type)
        return;
    const mask = count ? countPredicate(update.value, update.index) : undefined;
    const expression = count ? mask?.value : update.value;
    if (!expression)
        return;
    const inputs = vectorInputs(expression);
    if (count)
        inputs?.reads.add(update.index);
    if (!inputs || inputs.loads.length !== 1 || !inputs.reads.has(update.index))
        return;
    const read = binary(inputs.loads[0].ptr, b.AddInt32);
    if (!read || local(read.left) !== dst || !scale(read.right, loop.index))
        return;
    return { ...loop, offset: undefined, accumulator: update.index, value: update.value, seed, reads: inputs.reads, mask };
}
function loopLocals(stages) {
    const indices = new Set(stages.map(stage => stage.index));
    const offsets = new Set(stages.flatMap(stage => stage.offset === undefined ? [] : [stage.offset]));
    return { indices, offsets };
}
function invariantBases(stages, reductions = []) {
    const { indices, offsets } = loopLocals([...stages, ...reductions]);
    const { blocks, dst } = stages[0];
    const invariants = new Set([blocks, dst, ...stages.flatMap(stage => stage.sources)]);
    return ![...indices].some(n => invariants.has(n) || offsets.has(n)) &&
        ![...offsets].some(n => invariants.has(n)) &&
        !reductions.some(({ accumulator }) => invariants.has(accumulator) || indices.has(accumulator) || offsets.has(accumulator));
}
class SubstituteLoad extends ExpressionRewriter {
    replace(value, privateLoads) {
        this.replacements = privateLoads;
        this.index = 0;
        return this.visit(this.module.copyExpression(value));
    }
    replacements = [];
    index = 0;
    rewrite(expr) {
        return b.getExpressionId(expr) === b.LoadId ? this.replacements[this.index++] : expr;
    }
}
function packedMaskCount(m, op, values) {
    const [first, second, third, fourth] = values;
    if (op === b.BitmaskVecI32x4) {
        const low = m.i16x8.narrow_i32x4_s(first, second);
        const high = m.i16x8.narrow_i32x4_s(third, fourth);
        return m.i32.popcnt(m.i8x16.bitmask(m.i8x16.narrow_i16x8_s(low, high)));
    }
    const low = m.i8x16.bitmask(m.i8x16.narrow_i16x8_s(first, second));
    const high = m.i8x16.bitmask(m.i8x16.narrow_i16x8_s(third, fourth));
    return m.i32.popcnt(m.i32.or(low, m.i32.shl(high, m.i32.const(16))));
}
export class VectorMapFusion extends ExpressionRewriter {
    rewrites = 0;
    reductionSchedule = process.env["AS_SIMD_MAP_REDUCTION"] ??
        (targetScheduleEnabled(undefined, true) ? "4" : "0");
    statisticsSchedule = process.env["AS_SIMD_MAP_EXTRA_REDUCTIONS"] ??
        (simdTarget() === "arm64" ? "pack" : "1");
    packCounts = this.statisticsSchedule === "pack";
    extraReductions = this.packCounts || this.statisticsSchedule === "1";
    rewrite(expr) {
        const block = node(expr, b.BlockId);
        if (!block || block.children.length < 4)
            return expr;
        const { children } = block;
        const merged = [];
        for (let i = 0; i < children.length; ++i) {
            const first = mapLoop(children[i], children[i + 1]);
            if (!first || !invariantBases([first])) {
                merged.push(children[i]);
                continue;
            }
            const stages = [first];
            for (let j = i + 2; j + 1 < children.length; j += 2) {
                const stage = mapLoop(children[j], children[j + 1]);
                if (!stage || stage.blocks !== first.blocks || stage.dst !== first.dst ||
                    stage.sources.filter(src => src === first.dst).length !== 1 ||
                    !invariantBases([...stages, stage]))
                    break;
                stages.push(stage);
            }
            let end = i + stages.length * 2;
            const reductions = [];
            if (this.reductionSchedule === "1" || this.reductionSchedule === "4") {
                const limit = this.extraReductions ? 4 : 1;
                while (reductions.length < limit && end + 2 < children.length) {
                    const tail = reductionLoop(children[end], children[end + 1], children[end + 2], first.dst, this.extraReductions);
                    if (!tail || tail.blocks !== first.blocks ||
                        stages.some(stage => stage.reads.has(tail.accumulator)) ||
                        reductions.some(other => other.reads.has(tail.accumulator) || tail.reads.has(other.accumulator)) ||
                        !invariantBases(stages, [...reductions, tail]))
                        break;
                    reductions.push(tail);
                    end += 3;
                }
            }
            if (stages.length === 1 && !reductions.length) {
                merged.push(children[i]);
                continue;
            }
            merged.push(this.fuse(stages, children.slice(i, end), reductions));
            this.rewrites++;
            i = end - 1;
        }
        return merged.length === children.length ? expr : this.module.block(block.name, merged, block.type);
    }
    fuse(stages, original, reductions) {
        const m = this.module;
        const [first, ...later] = stages;
        const { dst, blocks } = first;
        const { indices, offsets } = loopLocals([...stages, ...reductions]);
        const api = b;
        const slot = (type) => api._BinaryenFunctionAddVar(this.currentFunction, type);
        const auxiliary = new Set(later.flatMap(stage => stage.sources.filter(src => src !== dst)));
        const sources = new Set([...first.sources, ...auxiliary]);
        const inputs = new Map([...sources].map(source => [source, slot(b.i32)]));
        const [output, remaining, saved] = Array.from({ length: 3 }, () => slot(b.i32));
        const span = slot(b.i64), capacity = slot(b.i64);
        const c = (n) => m.i32.const(n);
        const get = (n) => m.local.get(n, b.i32);
        const extend = (n) => m.i64.extend_u(get(n));
        const end = (n) => m.i64.add(extend(n), m.local.get(span, b.i64));
        const fits = (n) => m.i64.le_u(end(n), m.local.get(capacity, b.i64));
        let safe = [...sources, dst].map(fits).reduce((prev, next) => m.i32.and(prev, next));
        for (const src of new Set(first.sources)) {
            const independent = m.i32.or(m.i32.le_u(get(dst), get(src)), m.i64.le_u(end(src), extend(dst)));
            safe = m.i32.and(safe, independent);
        }
        for (const src of auxiliary) {
            const independent = m.i32.or(m.i64.le_u(end(dst), extend(src)), m.i64.le_u(end(src), extend(dst)));
            safe = m.i32.and(safe, independent);
        }
        const substitute = new SubstituteLoad(m);
        const label = first.label + (reductions.length ? "-as-simd-fused-reduction" : "-as-simd-fused-map");
        const mapped = reductions.length ? slot(b.v128) : 0;
        const packed = new Map();
        if (this.packCounts && this.reductionSchedule === "4") {
            for (const reduction of reductions) {
                if (reduction.mask?.op === b.BitmaskVecI16x8 || reduction.mask?.op === b.BitmaskVecI32x4)
                    packed.set(reduction, Array.from({ length: 4 }, () => slot(b.v128)));
            }
        }
        const emit = (offset, lane) => {
            const load = (source) => m.v128.load(offset, 1, get(inputs.get(source)));
            let value = substitute.replace(first.value, first.sources.map(load));
            for (const stage of later)
                value = substitute.replace(stage.value, stage.sources.map(src => src === dst ? value : load(src)));
            if (!reductions.length)
                return [m.v128.store(offset, 1, get(output), value)];
            const getMapped = () => m.local.get(mapped, b.v128);
            return [
                m.local.set(mapped, value),
                m.v128.store(offset, 1, get(output), getMapped()),
                ...reductions.map(reduction => {
                    const predicate = lane === undefined ? undefined : packed.get(reduction)?.[lane];
                    return predicate === undefined ?
                        m.local.set(reduction.accumulator, substitute.replace(reduction.value, [getMapped()])) :
                        m.local.set(predicate, substitute.replace(reduction.mask.value, [getMapped()]));
                }),
            ];
        };
        const advance = (size) => [...inputs.values(), output].map(input => m.local.set(input, m.i32.add(get(input), c(size))));
        const group = label + "-group4";
        const fourRemaining = () => m.i32.ge_u(get(remaining), c(4));
        const grouped = reductions.length && this.reductionSchedule === "4" ? [m.if(fourRemaining(), m.loop(group, m.block(null, [
                ...[0, 16, 32, 48].flatMap((offset, lane) => emit(offset, lane)),
                ...[...packed].map(([reduction, words]) => m.local.set(reduction.accumulator, m.i32.add(get(reduction.accumulator), packedMaskCount(m, reduction.mask.op, words.map(word => m.local.get(word, b.v128)))))),
                ...advance(64), m.local.set(remaining, m.i32.sub(get(remaining), c(4))),
                m.br(group, fourRemaining()),
            ])))] : [];
        const loop = m.loop(label, m.block(null, [
            m.local.set(remaining, m.i32.sub(m.local.tee(saved, get(remaining), b.i32), c(1))),
            m.if(get(saved), m.block(null, [
                ...emit(0),
                ...advance(16),
                m.br(label),
            ])),
        ]));
        const fast = m.block(null, [
            ...reductions.map(reduction => m.copyExpression(reduction.seed)),
            ...[...inputs].map(([source, input]) => m.local.set(input, get(source))),
            m.local.set(output, get(dst)), m.local.set(remaining, get(blocks)), ...grouped, loop,
            ...[...indices].map(n => m.local.set(n, get(blocks))),
            ...[...offsets].map(n => m.local.set(n, m.i32.shl(m.i32.sub(get(blocks), c(1)), c(4)))),
        ]);
        const guard = m.if(m.i32.ge_u(get(blocks), c(8)), m.block(null, [
            m.local.set(span, m.i64.shl(extend(blocks), m.i64.const(4))),
            m.local.set(capacity, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
            safe,
        ], b.i32), c(0));
        return m.if(guard, fast, m.block(null, original));
    }
}
