import b from "assemblyscript/binaryen";
import { binary, constant, decrementingCounter, local } from "./byte-loop.js";
import { hasNibbleTableRegisterMap, hasPackedWordRegisterMap, nibbleTableRegisterMap, packedNibbleRegisterMap, packedWordRegisterMap } from "./nibble-tables.js";
import { ExpressionRewriter } from "./visitor.js";
function node(expr, id) {
    return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) : undefined;
}
function scalarSet(expr) {
    const set = node(expr, b.LocalSetId);
    return set && !set.isTee && b.getExpressionType(set.value) === b.i32 ? set : undefined;
}
function pureReset(expr, updated) {
    const n = b.getExpressionInfo(expr);
    if (n.id === b.ConstId)
        return n.type === b.i32;
    if (n.id === b.LocalGetId)
        return n.type === b.i32 && !updated.has(n.index);
    const bin = n;
    return n.id === b.BinaryId && [b.AddInt32, b.SubInt32, b.ShlInt32].includes(bin.op) &&
        pureReset(bin.left, updated) && pureReset(bin.right, updated);
}
const wordOperations = new Set([b.AndInt64, b.OrInt64, b.XorInt64, b.ShlInt64, b.ShrUInt64,
    b.ShrSInt64, b.AddInt64, b.SubInt64, b.MulInt64]);
function cursorPass(expr, bytes, stride = bytes) {
    const type = bytes === 8 ? b.i64 : b.v128;
    const loop = node(expr, b.LoopId);
    const header = loop && node(loop.body, b.BlockId);
    const gate = node(header?.children[1] ?? 0, b.IfId);
    const counter = header && gate && decrementingCounter(header, gate);
    const body = gate && node(gate.ifTrue, b.BlockId);
    if (!loop || !counter || !body || body.children.length < 4 || body.children.length > 16)
        return;
    const back = node(body.children.at(-1), b.BreakId);
    if (!back || back.name !== loop.name || back.value || back.condition)
        return;
    const storeIndex = body.children.findIndex(value => b.getExpressionId(value) === b.StoreId);
    if (storeIndex < 0)
        return;
    const store = node(body.children[storeIndex], b.StoreId);
    const dst = local(store.ptr);
    if (dst === undefined || store.bytes !== bytes || store.offset < 0 || store.offset >= stride || store.isAtomic ||
        b.getExpressionType(store.value) !== type)
        return;
    const locals = body.children.slice(0, storeIndex);
    const reads = new Set(), writes = new Set(), incoming = new Set();
    const offsets = new Map();
    let budget = 256;
    function pure(value) {
        if (--budget < 0)
            return false;
        const n = b.getExpressionInfo(value);
        switch (n.id) {
            case b.ConstId: return n.type === type;
            case b.LocalGetId: {
                if (n.type !== type)
                    return false;
                const i = n.index;
                if (!writes.has(i))
                    incoming.add(i);
                return true;
            }
            case b.LocalSetId: {
                const set = n;
                if (b.getExpressionType(set.value) !== type || !pure(set.value))
                    return false;
                writes.add(set.index);
                return true;
            }
            case b.LoadId: {
                const load = n;
                const src = local(load.ptr);
                if (src === undefined || load.type !== type || load.bytes !== bytes || load.isAtomic ||
                    load.offset < 0 || load.offset >= stride || load.offset % bytes)
                    return false;
                reads.add(src);
                const seen = offsets.get(src) ?? new Set();
                seen.add(load.offset);
                offsets.set(src, seen);
                return true;
            }
            case b.BlockId: {
                const block = n;
                return block.children.every(pure);
            }
            case b.UnaryId: {
                const value = n.value;
                return n.type === b.v128 && (b.getExpressionId(value) === b.ConstId || pure(value));
            }
            case b.BinaryId:
            case b.SIMDShuffleId: {
                const args = n;
                return n.type === type && (bytes === 16 || wordOperations.has(args.op)) && pure(args.left) && pure(args.right);
            }
            case b.SIMDShiftId: {
                const shift = n;
                return b.getExpressionId(shift.shift) === b.ConstId && pure(shift.vec);
            }
            case b.SIMDTernaryId: {
                const ternary = n;
                return pure(ternary.a) && pure(ternary.b) && pure(ternary.c);
            }
            default: return false;
        }
    }
    const statements = [];
    const written = new Set();
    let split = 0;
    for (; split < body.children.length - 1; ++split) {
        const expr = body.children[split];
        if (scalarSet(expr))
            break;
        const output = node(expr, b.StoreId);
        if (output) {
            if (local(output.ptr) !== dst || output.bytes !== bytes || output.offset < 0 || output.offset >= stride || output.offset % bytes ||
                output.isAtomic || written.has(output.offset) || !pure(output.value))
                return;
            written.add(output.offset);
        }
        else {
            const set = node(expr, b.LocalSetId);
            if (!set || set.isTee || b.getExpressionType(set.value) !== type ||
                (stride === bytes && written.size) || !pure(expr))
                return;
        }
        statements.push({ expr, output });
    }
    if (written.size !== stride / bytes || !reads.size || reads.size > 3 || reads.has(dst) ||
        [...incoming].some(i => writes.has(i)))
        return;
    const cursors = new Set([dst, ...reads]);
    if (cursors.has(counter.saved) || cursors.has(counter.counter))
        return;
    for (const child of body.children.slice(split, -1)) {
        const set = scalarSet(child);
        if (!set || !cursors.delete(set.index))
            return;
        const step = binary(set.value, b.AddInt32);
        if (!step || local(step.left) !== set.index || !constant(step.right, stride))
            return;
    }
    if (cursors.size)
        return;
    return { label: loop.name, ...counter, dst, reads, writes, incoming, locals, store, offsets, statements };
}
function xorLoadCursors(expr) {
    const xor = binary(expr, b.XorVec128);
    const left = xor && node(xor.left, b.LoadId);
    const right = xor && node(xor.right, b.LoadId);
    const a = left && local(left.ptr), d = right && local(right.ptr);
    return a !== undefined && d !== undefined && a !== d ? [a, d] : undefined;
}
function mixedCursorMap(first, next, common) {
    if (first.locals.length || next.locals.length || first.reads.size !== 2 || next.writes.size || common.size !== 1)
        return;
    const map = packedNibbleRegisterMap(first.store.value);
    const sources = map && xorLoadCursors(map.anchor);
    const outputs = xorLoadCursors(next.store.value);
    if (!map || !sources || !outputs || !outputs.includes(first.dst))
        return;
    const parity = common.get(outputs.find(cursor => cursor !== first.dst));
    return parity !== undefined && sources.includes(parity) ? { map, sources, parity } : undefined;
}
class CursorLoads extends ExpressionRewriter {
    load;
    replace(expr, load) {
        this.load = load;
        return this.visit(this.module.copyExpression(expr));
    }
    rewrite(expr) {
        const load = node(expr, b.LoadId);
        if (load)
            return this.load(local(load.ptr), load.offset);
        const block = node(expr, b.BlockId);
        return block?.name ? this.module.block(null, block.children, block.type) : expr;
    }
}
const raw = b;
export class CursorMapFusion extends ExpressionRewriter {
    width;
    stage;
    compactGuard;
    tuned;
    gpBlocks;
    bytes;
    pairs;
    rewrites = 0;
    rewrittenFunctions = new Set();
    constructor(m, width, stage, compactGuard, tuned, gpBlocks = 0, bytes = 16, pairs = false) {
        super(m);
        this.width = width;
        this.stage = stage;
        this.compactGuard = compactGuard;
        this.tuned = tuned;
        this.gpBlocks = gpBlocks;
        this.bytes = bytes;
        this.pairs = pairs;
    }
    rewrite(expr) {
        const block = node(expr, b.BlockId);
        if (!block || block.children.length < 3)
            return expr;
        const children = [];
        for (let i = 0; i < block.children.length; ++i) {
            const stride = this.pairs ? 16 : this.bytes;
            const first = cursorPass(block.children[i], this.bytes, stride);
            const reset = first && scalarSet(block.children[i + 1]);
            const next = first && reset?.index === first.dst ? cursorPass(block.children[i + 2], this.bytes, stride) : undefined;
            if (!first || !reset || !next) {
                children.push(block.children[i]);
                continue;
            }
            const updated = new Set([first.dst, first.counter, first.saved, ...first.reads]);
            const otherReads = [...next.reads].filter(src => src !== first.dst);
            if (!next.reads.has(first.dst) || next.dst === first.dst ||
                [next.dst, next.counter, ...otherReads].some(i => updated.has(i)) ||
                !pureReset(reset.value, updated) ||
                [...first.incoming].some(i => next.writes.has(i)) || [...next.incoming].some(i => first.writes.has(i))) {
                children.push(block.children[i]);
                continue;
            }
            const aliases = new Map();
            let start = i;
            while (start > 0 && i - start < 8 && scalarSet(block.children[start - 1]))
                --start;
            for (let j = start; j < i; ++j) {
                const set = scalarSet(block.children[j]);
                const value = local(set.value);
                aliases.set(set.index, value === undefined ? -j - 1 : aliases.get(value) ?? value);
            }
            const common = new Map();
            const root = (src) => aliases.get(src) ?? src;
            for (const src of otherReads) {
                const same = [...first.reads].find(candidate => root(candidate) === root(src) &&
                    [...next.offsets.get(src)].every(offset => first.offsets.get(candidate)?.has(offset)));
                if (same !== undefined)
                    common.set(src, same);
            }
            const packed = this.bytes === 8;
            if (this.tuned && (first.reads.size !== 2 || next.reads.size !== 2 || common.size !== 1 || !this.pairs && (!binary(next.store.value, packed ? b.XorInt64 : b.XorVec128) ||
                !(packed ? hasPackedWordRegisterMap(first.store.value) : hasNibbleTableRegisterMap(this.module, first.store.value))))) {
                children.push(block.children[i]);
                continue;
            }
            const mixed = this.gpBlocks ? mixedCursorMap(first, next, common) : undefined;
            if (this.gpBlocks && !mixed) {
                children.push(block.children[i]);
                continue;
            }
            children.push(this.fuse(first, next, reset.value, common, block.children.slice(i, i + 3), mixed));
            ++this.rewrites;
            this.rewrittenFunctions.add(this.currentFunction);
            i += 2;
        }
        return children.length === block.children.length ? expr : this.module.block(block.name, children, block.type);
    }
    fuse(first, next, reset, common, original, mixed) {
        const m = this.module, i = m.i32, l = m.i64;
        const bytes = this.bytes, packed = bytes === 8, type = packed ? b.i64 : b.v128;
        const stride = this.pairs ? 16 : bytes;
        const memory = packed ? m.i64 : m.v128;
        const slot = (type) => raw._BinaryenFunctionAddVar(this.currentFunction, type);
        const at = (n) => m.local.get(n, b.i32);
        const valueAt = (n) => m.local.get(n, type);
        const wide = (n) => l.extend_u(at(n));
        const span = slot(b.i64), capacity = slot(b.i64), offset = slot(b.i32), remaining = slot(b.i32);
        const readSpan = () => m.local.get(span, b.i64);
        const limit = () => m.local.get(capacity, b.i64);
        const end = (start) => l.add(wide(start), readSpan());
        const out = [first.dst, next.dst];
        const inputs = new Set([...first.reads, ...[...next.reads].filter(src => src !== first.dst && !common.has(src))]);
        const separate = (a, d) => {
            if (!this.compactGuard)
                return i.or(l.le_u(end(a), wide(d)), l.le_u(end(d), wide(a)));
            return i.and(i.ge_u(i.sub(at(a), at(d)), i.wrap(readSpan())), i.ge_u(i.sub(at(d), at(a)), i.wrap(readSpan())));
        };
        const checks = [i.eq(at(first.counter), at(next.counter)), i.eq(at(first.dst), m.copyExpression(reset)),
            ...[...common].map(([src, same]) => i.eq(at(src), at(same))),
            ...(this.compactGuard ? [l.ge_u(limit(), readSpan())] : []),
            ...[...inputs, ...out].map(src => this.compactGuard ? l.le_u(wide(src), l.sub(limit(), readSpan())) :
                l.le_u(end(src), limit())),
            separate(...out),
            ...out.flatMap(dst => [...inputs].map(src => separate(dst, src))),
        ];
        const replace = new CursorLoads(m);
        const address = (cursor) => i.add(at(cursor), at(offset));
        const producer = (byte, saved, bank) => {
            const load = (src) => valueAt(bank.get(src));
            const value = replace.replace(first.store.value, load);
            const lookup = packed ? packedWordRegisterMap(m, this.currentFunction, value) :
                process.env["AS_SIMD_NIBBLE_TABLES"] !== "0" ? nibbleTableRegisterMap(m, this.currentFunction, value) : 0;
            return [
                ...[...bank].map(([src, temp]) => m.local.set(temp, memory.load(byte, 1, address(src)))),
                ...first.locals.map(expr => replace.replace(expr, load)),
                memory.store(byte, first.store.align, address(first.dst), m.local.tee(saved, lookup || value, type)),
            ];
        };
        const consumer = (byte, saved, bank) => {
            const load = (src) => src === first.dst ? valueAt(saved) :
                common.has(src) ? valueAt(bank.get(common.get(src))) : memory.load(byte, 1, address(src));
            return [...next.locals.map(expr => replace.replace(expr, load)),
                memory.store(byte, next.store.align, address(next.dst), replace.replace(next.store.value, load))];
        };
        const pairs = (byte) => {
            const saved = [slot(b.i64), slot(b.i64)];
            const bank = new Map([...first.offsets].map(([src, offsets]) => [src,
                new Map([...offsets].map(offset => [offset, slot(b.i64)]))]));
            const loadFirst = (src, offset) => valueAt(bank.get(src).get(offset));
            const loadNext = (src, offset) => src === first.dst ? valueAt(saved[offset / 8]) :
                common.has(src) ? loadFirst(common.get(src), offset) : l.load(byte + offset, 1, address(src));
            const emit = (pass, load, publish) => pass.statements.map(({ expr, output }) => {
                if (!output)
                    return replace.replace(expr, load);
                const value = replace.replace(output.value, load);
                return l.store(byte + output.offset, output.align, address(pass.dst), publish ? m.local.tee(saved[output.offset / 8], value, b.i64) : value);
            });
            return [[...bank].flatMap(([src, offsets]) => [...offsets].map(([offset, slot]) => m.local.set(slot, l.load(byte + offset, 1, address(src)))))
                    .concat(emit(first, loadFirst, true)), emit(next, loadNext, false)];
        };
        const wordPair = (byte, plan) => {
            const firstOutput = [], secondOutput = [];
            const other = plan.sources.find(src => src !== plan.parity);
            const word = (n) => m.local.get(n, b.i64);
            for (const delta of [byte, byte + 8]) {
                const parity = slot(b.i64), seed = slot(b.i64), saved = slot(b.i64);
                firstOutput.push(m.local.set(parity, l.load(delta, 1, address(plan.parity))), m.local.set(seed, l.xor(word(parity), l.load(delta, 1, address(other)))), l.store(delta, 1, address(first.dst), m.local.tee(saved, plan.map.emit(m, this.currentFunction, () => word(seed)), b.i64)));
                const consume = l.store(delta, 1, address(next.dst), l.xor(word(parity), word(saved)));
                (this.compactGuard ? firstOutput : secondOutput).push(consume);
            }
            return [firstOutput, secondOutput];
        };
        const groups = (width, staged) => {
            const steps = Array.from({ length: width }, (_, index) => {
                if (this.pairs)
                    return pairs(index * stride);
                if (mixed && index >= width - this.gpBlocks - 1 && index < width - 1)
                    return wordPair(index * 16, mixed);
                const saved = slot(type);
                const bank = new Map([...first.reads].map(src => [src, slot(type)]));
                return [producer(index * bytes, saved, bank), consumer(index * bytes, saved, bank)];
            });
            const work = staged ? [...steps.map(step => step[0]), ...steps.map(step => step[1])].flat() : steps.flat(2);
            const label = first.label + "-as-simd-cursor-map-" + width;
            const enough = () => i.ge_u(at(remaining), i.const(width));
            return m.if(enough(), m.loop(label, m.block(null, [...work,
                m.local.set(offset, i.add(at(offset), i.const(width * stride))),
                m.local.set(remaining, i.sub(at(remaining), i.const(width))),
                m.br(label, enough()),
            ])));
        };
        const finish = (pass) => [
            ...[pass.dst, ...pass.reads].map(cursor => m.local.set(cursor, i.add(at(cursor), at(offset)))),
            m.local.set(pass.saved, i.const(0)),
            m.local.set(pass.counter, i.const(-1)),
        ];
        const exit = first.label + "-as-simd-cursor-map-exit";
        const fast = m.block(null, [
            m.local.set(offset, i.const(0)), m.local.set(remaining, at(first.counter)),
            ...(this.width === 1 ? [] : [groups(this.width, this.stage)]), groups(1, false),
            ...finish(first), m.copyExpression(original[1]), ...finish(next), m.br(exit),
        ]);
        const guarded = m.if(i.and(i.ge_u(at(first.counter), i.const(8)), i.lt_u(at(first.counter), i.const(0x100000000 / stride))), m.block(null, [
            m.local.set(span, l.shl(wide(first.counter), l.const(stride === 8 ? 3 : 4))),
            m.local.set(capacity, l.shl(l.extend_u(m.memory.size()), l.const(16))),
            m.if(checks.reduce((a, d) => i.and(a, d)), fast),
        ]));
        return m.block(exit, [guarded, ...original]);
    }
}
