import b from "assemblyscript/binaryen";
import { binary, constant, load, local } from "./byte-loop.js";
import { ExpressionRewriter } from "./visitor.js";
const raw = b;
function as(expr, id) {
    return b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) : undefined;
}
function body(expr, relation, size) {
    const loop = as(expr, b.LoopId);
    const guard = loop && as(loop.body, b.IfId);
    if (!loop || !guard || guard.ifFalse)
        return;
    const test = binary(guard.condition, relation);
    const items = as(guard.ifTrue, b.BlockId)?.children;
    if (!test || items?.length !== size)
        return;
    const back = as(items[size - 1], b.BreakId);
    if (!back || back.name !== loop.name || back.value || back.condition)
        return;
    return { label: loop.name, test, items };
}
function assignment(expr, tee = false) {
    const set = as(expr, b.LocalSetId);
    return set && !!set.isTee === tee ? set : undefined;
}
function step(expr, index, amount) {
    const set = assignment(expr);
    const add = set && binary(set.value, b.AddInt32);
    return set?.index === index && add && local(add.left) === index && constant(add.right, amount);
}
function sampleLoop(expr) {
    const loop = body(expr, b.LtUInt32, 5);
    if (!loop)
        return;
    const index = local(loop.test.left), end = local(loop.test.right);
    if (index === undefined || end === undefined || !step(loop.items[3], index, 1))
        return;
    const acc = assignment(loop.items[0]), held = assignment(loop.items[1]);
    const join = acc && binary(acc.value, b.OrInt32);
    const append = join && binary(join.left, b.ShlInt32);
    const sample = join && binary(join.right, b.ShrUInt32);
    if (!acc || !held || !append || !sample || local(append.left) !== acc.index)
        return;
    const width = local(append.right), discard = local(sample.right);
    const bump = binary(held.value, b.AddInt32);
    if (width === undefined || discard === undefined || !bump ||
        local(bump.left) !== held.index || local(bump.right) !== width)
        return;
    const read = load(sample.left, 2);
    const address = read && binary(read.ptr, b.AddInt32);
    const scale = address && binary(address.right, b.MulInt32);
    const src = address && local(address.left);
    if (src === undefined || !scale || !constant(scale.left, 2) || local(scale.right) !== index)
        return;
    const drain = body(loop.items[2], b.GeUInt32, 3);
    if (!drain || local(drain.test.left) !== held.index || !constant(drain.test.right, 8))
        return;
    const advance = assignment(drain.items[0]);
    const next = advance && binary(advance.value, b.AddInt32);
    const save = next && assignment(next.left, true);
    const store = as(drain.items[1], b.StoreId);
    if (!advance || !next || !save || local(save.value) !== advance.index || !constant(next.right, 1) ||
        !store || store.isAtomic || store.bytes !== 1 || store.offset || local(store.ptr) !== save.index)
        return;
    const emit = binary(store.value, b.ShrUInt32);
    const left = emit && assignment(emit.right, true);
    const drop = left && binary(left.value, b.SubInt32);
    if (!emit || local(emit.left) !== acc.index || left?.index !== held.index ||
        !drop || local(drop.left) !== held.index || !constant(drop.right, 8))
        return;
    const dst = advance.index, savedDst = save.index;
    if (new Set([index, end, acc.index, held.index, width, discard, src, dst, savedDst]).size !== 9)
        return;
    return { label: loop.label, index, end, acc: acc.index, held: held.index, width, discard, src, dst, savedDst };
}
export class PackedSamples extends ExpressionRewriter {
    schedule;
    rewrites = 0;
    constructor(module, schedule) {
        super(module);
        this.schedule = schedule;
    }
    rewrite(expr) {
        if (b.getExpressionId(expr) !== b.LoopId)
            return expr;
        const loop = sampleLoop(expr);
        if (!loop)
            return expr;
        if (this.schedule === "words") {
            const m = this.module;
            const bits = m.local.get(loop.width, b.i32);
            const widths = [8, 9, 10, 11, 12, 13, 14, 15];
            this.rewrites++;
            return m.block(null, [
                widths.reduceRight((fallback, width) => m.if(m.i32.eq(m.copyExpression(bits), m.i32.const(width)), this.packWords(loop, width), fallback), m.nop()),
                expr,
            ]);
        }
        const { index, end, acc, held, width, discard, src, dst, savedDst } = loop;
        const m = this.module, { i32: i, i64: w, i32x4: lanes, v128: v } = m;
        const get = (n) => m.local.get(n, b.i32);
        const slot = (type) => raw._BinaryenFunctionAddVar(this.currentFunction, type);
        const previous = slot(b.v128), input = slot(b.v128), output = slot(b.v128);
        const vec = (n) => m.local.get(n, b.v128);
        const set = m.local.set, c = i.const, k = w.const;
        const count = () => i.sub(get(end), get(index));
        const start = () => w.add(w.extend_u(get(src)), w.shl(w.extend_u(get(index)), k(1)));
        const limit = () => w.add(w.extend_u(get(src)), w.shl(w.extend_u(get(end)), k(1)));
        const outEnd = () => w.add(w.extend_u(get(dst)), w.shr_u(w.add(w.mul(w.extend_u(count()), k(12)), k(4)), k(3)));
        const memory = () => w.shl(w.extend_u(m.memory.size()), k(16));
        const range = [
            i.lt_u(get(index), get(end)), i.ge_u(count(), c(16)), i.eq(get(held), c(4)),
            i.eq(get(discard), c(4)), i.eq(get(width), c(12)),
        ].reduce(i.and);
        const safe = [
            w.le_u(limit(), memory()), w.lt_u(outEnd(), k(0x100000000n)), w.le_u(outEnd(), memory()),
            i.or(w.le_u(outEnd(), start()), w.le_u(limit(), w.extend_u(get(dst)))),
        ].reduce(i.and);
        const prior = m.i8x16.shuffle(vec(previous), vec(input), [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27]);
        const carry = v.and(prior, lanes.splat(c(0x00f00000)));
        const even = lanes.shl(v.and(vec(input), lanes.splat(c(0x0000fff0))), c(4));
        const pair = v.or(v.or(even, carry), lanes.shr_u(vec(input), c(24)));
        const packed = slot(b.v128);
        const label = loop.label + ".as-simd-pack12";
        const fast = m.block(null, [
            set(previous, lanes.splat(i.shl(get(acc), c(20)))),
            m.loop(label, m.block(null, [
                set(input, v.load(0, 1, i.add(get(src), i.shl(get(index), c(1))))),
                set(packed, pair),
                set(output, m.i8x16.shuffle(vec(packed), vec(packed), [2, 1, 0, 6, 5, 4, 10, 9, 8, 14, 13, 12, 0, 0, 0, 0])),
                v.store64_lane(0, 1, 0, get(dst), vec(output)),
                v.store32_lane(8, 1, 2, get(dst), vec(output)),
                set(previous, vec(input)),
                set(index, i.add(get(index), c(8))),
                set(dst, i.add(get(dst), c(12))),
                m.br(label, i.ge_u(count(), c(8))),
            ])),
            set(savedDst, i.sub(get(dst), c(1))),
            set(acc, i.or(i.shl(i.shr_u(lanes.extract_lane(vec(previous), 2), c(20)), c(24)), i.or(i.shl(i.and(lanes.extract_lane(vec(previous), 3), c(0xfff0)), c(8)), i.shr_u(lanes.extract_lane(vec(previous), 3), c(20))))),
        ]);
        this.rewrites++;
        const pack12 = m.if(range, m.if(safe, fast));
        if (this.schedule === "1")
            return m.block(null, [pack12, expr]);
        const widths = this.schedule === "even" ? [8, 10, 14] : [8, 9, 10, 11, 13, 14, 15];
        const otherWidths = widths.reduceRight((fallback, bits) => m.if(i.eq(get(width), c(bits)), this.packWidth(loop, bits), fallback), m.nop());
        return m.block(null, [m.if(i.eq(get(width), c(12)), pack12, otherWidths), expr]);
    }
    packWords(loop, bits) {
        const { index, end, acc, held, discard, src, dst, savedDst } = loop;
        const m = this.module, { i32: i, i64: w } = m;
        const c = i.const, k = w.const, set = m.local.set;
        const get = (n) => m.local.get(n, b.i32);
        const slot = () => raw._BinaryenFunctionAddVar(this.currentFunction, b.i64);
        const word = (n) => m.local.get(n, b.i64);
        const input = slot(), carry = slot(), output = slot();
        const dropped = 16 - bits, phase = dropped & 7;
        const count = () => i.sub(get(end), get(index));
        const address = (n) => w.add(w.extend_u(get(src)), w.shl(w.extend_u(get(n)), k(1)));
        const outEnd = () => w.add(w.extend_u(get(dst)), w.shr_u(w.add(w.mul(w.extend_u(count()), k(bits)), k(phase)), k(3)));
        const limit = () => w.shl(w.extend_u(m.memory.size()), k(16));
        const range = [
            i.lt_u(get(index), get(end)), i.ge_u(count(), c(16)),
            i.eq(get(held), c(phase)), i.eq(get(discard), c(dropped)),
        ].reduce(i.and);
        const safe = [
            w.le_u(address(end), limit()), w.le_u(outEnd(), limit()), w.lt_u(outEnd(), k(0x100000000n)),
            i.or(w.le_u(outEnd(), address(index)), w.le_u(address(end), w.extend_u(get(dst)))),
        ].reduce(i.and);
        const move = (destination, limitBits) => {
            const shifts = new Map();
            for (let sample = 0; sample < 4; sample++) {
                for (let bit = 0; bit < bits; bit++) {
                    const to = destination(sample, bit);
                    if (to >= limitBits)
                        continue;
                    const from = sample * 16 + dropped + bit;
                    const shift = to - from;
                    shifts.set(shift, (shifts.get(shift) ?? 0n) | (1n << BigInt(from)));
                }
            }
            return [...shifts].map(([shift, mask]) => {
                const value = w.and(word(input), k(mask));
                return shift > 0 ? w.shl(value, k(shift)) : shift < 0 ? w.shr_u(value, k(-shift)) : value;
            }).reduce(w.or);
        };
        const loadAt = (offset) => w.load(offset, 1, i.add(get(src), i.shl(get(index), c(1))));
        const steps = [];
        let written = 0, pending = phase;
        for (const offset of [0, 8]) {
            const bytes = (pending + 4 * bits) >> 3;
            const next = (pending + 4 * bits) & 7;
            const moved = move((sample, bit) => {
                const stream = pending + (sample + 1) * bits - bit - 1;
                return stream ^ 7;
            }, bytes * 8);
            const packed = pending
                ? w.or(moved, w.shl(w.and(word(carry), k((1 << pending) - 1)), k(8 - pending)))
                : moved;
            steps.push(set(input, loadAt(offset)), set(output, packed));
            if (bytes === 8)
                steps.push(w.store(written, 1, get(dst), word(output)));
            else {
                steps.push(i.store(written, 1, get(dst), i.wrap(word(output))));
                if (bytes & 2)
                    steps.push(i.store16(written + 4, 1, get(dst), i.wrap(w.shr_u(word(output), k(32)))));
                if (bytes & 1)
                    steps.push(i.store8(written + bytes - 1, 1, get(dst), i.wrap(w.shr_u(word(output), k(8 * (bytes - 1))))));
            }
            if (next)
                steps.push(set(carry, w.shr_u(word(input), k(48 + dropped))));
            written += bytes;
            pending = next;
        }
        const label = loop.label + ".as-simd-pack-words" + bits;
        steps.push(set(index, i.add(get(index), c(8))), set(dst, i.add(get(dst), c(written))), m.br(label, i.ge_u(count(), c(8))));
        const last = move((sample, bit) => (3 - sample) * bits + bit, 32);
        return m.if(range, m.if(safe, m.block(null, [
            set(carry, w.extend_u(get(acc))),
            m.loop(label, m.block(null, steps)),
            set(savedDst, i.sub(get(dst), c(1))), set(acc, i.wrap(last)),
        ])));
    }
    packWidth(loop, bits) {
        const { index, end, acc, held, discard, src, dst, savedDst } = loop;
        const m = this.module, { i32: i, i64: w, i64x2: lanes, v128: v } = m;
        const c = i.const, k = w.const, set = m.local.set;
        const get = (n) => m.local.get(n, b.i32);
        const slot = () => raw._BinaryenFunctionAddVar(this.currentFunction, b.v128);
        const vec = (n) => m.local.get(n, b.v128);
        const input = slot(), previous = slot(), packed = slot(), output = slot();
        const dropped = 16 - bits, phase = dropped & 7;
        const mask = (1 << bits) - 1;
        const read = () => v.load(0, 1, i.add(get(src), i.shl(get(index), c(1))));
        const splat = (value) => lanes.splat(k(value));
        const shuffle = (value, order) => m.i8x16.shuffle(vec(value), vec(value), [...order, ...Array(16 - order.length).fill(0)]);
        const count = () => i.sub(get(end), get(index));
        const address = (base, n) => w.add(w.extend_u(get(base)), w.shl(w.extend_u(get(n)), k(1)));
        const outEnd = () => w.add(w.extend_u(get(dst)), w.shr_u(w.add(w.mul(w.extend_u(count()), k(bits)), k(phase)), k(3)));
        const limit = () => w.shl(w.extend_u(m.memory.size()), k(16));
        const safe = [
            w.le_u(address(src, end), limit()), w.le_u(outEnd(), limit()), w.lt_u(outEnd(), k(0x100000000n)),
            i.or(w.le_u(outEnd(), address(src, index)), w.le_u(address(src, end), w.extend_u(get(dst)))),
        ].reduce(i.and);
        const range = [
            i.lt_u(get(index), get(end)), i.ge_u(count(), c(16)),
            i.eq(get(held), c(phase)), i.eq(get(discard), c(dropped)),
        ].reduce(i.and);
        const init = [], body = [set(input, read())], finish = [];
        if (bits === 8) {
            body.push(set(output, shuffle(input, [1, 3, 5, 7, 9, 11, 13, 15])));
            finish.push(set(acc, m.i32x4.extract_lane(shuffle(output, [7, 6, 5, 4]), 0)));
        }
        else {
            const reversed = slot();
            body.push(set(reversed, shuffle(input, [6, 7, 4, 5, 2, 3, 0, 1, 14, 15, 12, 13, 10, 11, 8, 9])));
            init.push(set(previous, lanes.splat(w.extend_u(i.shl(get(acc), c(dropped))))));
            const prior = m.i8x16.shuffle(vec(previous), vec(reversed), Array.from({ length: 16 }, (_, n) => n + 8));
            const nextPhase = (phase + 4 * bits) & 7;
            const common = Math.min(phase, nextPhase);
            const carryMask = (count) => ((1 << count) - 1) << dropped;
            const carries = phase === nextPhase ? splat(BigInt(carryMask(phase))) :
                v.const(Array.from({ length: 16 }, (_, n) => (n & 7) >= 2 ? 0 :
                    (carryMask(n < 8 ? phase : nextPhase) >>> (8 * (n & 7))) & 255));
            const carry = lanes.shl(v.and(prior, carries), c(4 * bits - common - dropped));
            const fields = Array.from({ length: 4 }, (_, lane) => lanes.shr_u(v.and(vec(reversed), splat(BigInt(mask) << BigInt(16 * lane + dropped))), c((lane + 1) * dropped + common)));
            body.push(set(packed, [carry, ...fields].reduce(v.or)));
            if (phase !== nextPhase) {
                const halves = Array.from({ length: 16 }, (_, n) => n + 16 * Number((n < 8 ? nextPhase : phase) !== common));
                body.push(set(packed, m.i8x16.shuffle(vec(packed), lanes.shr_u(vec(packed), c(4)), halves)));
            }
            const firstBytes = (phase + 4 * bits) >> 3;
            const secondBytes = bits - firstBytes;
            const first = Array.from({ length: firstBytes }, (_, n) => firstBytes - 1 - n);
            const second = Array.from({ length: secondBytes }, (_, n) => 8 + secondBytes - 1 - n);
            body.push(set(output, shuffle(packed, [...first, ...second])), set(previous, vec(reversed)));
            const sample = (lane) => i.shr_u(m.i16x8.extract_lane_u(vec(input), lane), c(dropped));
            let tail = sample(7);
            for (let n = 1; n * bits < 32; n++)
                tail = i.or(i.shl(sample(7 - n), c(n * bits)), tail);
            finish.push(set(acc, tail));
        }
        body.push(v.store64_lane(0, 1, 0, get(dst), vec(output)));
        const scalarTail = this.schedule === "all-gp" && (bits & 1)
            ? raw._BinaryenFunctionAddVar(this.currentFunction, b.i64) : undefined;
        if (scalarTail !== undefined)
            body.push(set(scalarTail, lanes.extract_lane(vec(output), 1)));
        const tailWord = (offset) => {
            const word = m.local.get(scalarTail, b.i64);
            return i.wrap(offset === 8 ? word : w.shr_u(word, k((offset - 8) * 8)));
        };
        if (bits & 4)
            body.push(scalarTail !== undefined
                ? i.store(8, 1, get(dst), tailWord(8)) : v.store32_lane(8, 1, 2, get(dst), vec(output)));
        if (bits & 2) {
            const offset = bits & ~3;
            body.push(scalarTail !== undefined
                ? i.store16(offset, 1, get(dst), tailWord(offset))
                : v.store16_lane(offset, 1, offset / 2, get(dst), vec(output)));
        }
        if (bits & 1)
            body.push(scalarTail !== undefined
                ? i.store8(bits - 1, 1, get(dst), tailWord(bits - 1))
                : v.store8_lane(bits - 1, 1, bits - 1, get(dst), vec(output)));
        const label = loop.label + ".as-simd-pack" + bits;
        body.push(set(index, i.add(get(index), c(8))), set(dst, i.add(get(dst), c(bits))), m.br(label, i.ge_u(count(), c(8))));
        return m.if(range, m.if(safe, m.block(null, [
            ...init, m.loop(label, m.block(null, body)), set(savedDst, i.sub(get(dst), c(1))), ...finish,
        ])));
    }
}
