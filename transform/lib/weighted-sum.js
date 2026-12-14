import b from "assemblyscript/binaryen";
import { binary, byteLoop, load, local } from "./byte-loop.js";
import { groupAdler, packedAdlerWeight16 } from "./adler-groups.js";
import { adlerByteDotSchedule, relaxedByteDotAdd, signedByteBias } from "./dot-product.js";
import { simdTarget, targetScheduleEnabled } from "./target.js";
export function weightedBytesEnabled() {
    return targetScheduleEnabled(process.env["AS_SIMD_WEIGHTED_BYTES"], true);
}
export function weightedByteLoop(expr) {
    const parsed = byteLoop(expr);
    if (!parsed)
        return;
    const { pointer, end, updates } = parsed;
    if (b.getExpressionId(updates[updates.length - 1]) !== b.LocalSetId)
        return;
    const last = b.getExpressionInfo(updates[updates.length - 1]);
    if (last.isTee)
        return;
    const total = last.index, outer = binary(last.value, b.AddInt32);
    if (!outer)
        return;
    const operand = local(outer.left) === total ? outer.right : local(outer.right) === total ? outer.left : 0;
    if (!operand)
        return;
    const firstExpr = updates.length === 2 ? updates[0] : operand;
    if (b.getExpressionId(firstExpr) !== b.LocalSetId)
        return;
    const first = b.getExpressionInfo(firstExpr);
    if ((updates.length === 1) !== !!first.isTee ||
        (updates.length === 2 && local(operand) !== first.index))
        return;
    const sum = first.index, add = binary(first.value, b.AddInt32);
    if (!add || new Set([sum, total, pointer, end]).size !== 4)
        return;
    const byte = local(add.left) === sum
        ? load(add.right, 1)
        : local(add.right) === sum
            ? load(add.left, 1)
            : undefined;
    if (!byte || local(byte.ptr) !== pointer)
        return;
    return { ...parsed, sum, total };
}
export function foldWeightedBytes(m, func, expr, copyDelta, readOnlyGroups = false, pairedCopy = false) {
    if (!m.hasMemory() ||
        m.getMemoryInfo().shared ||
        m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory))
        return expr;
    const parsed = weightedByteLoop(expr);
    if (!parsed)
        return expr;
    const { pointer, end, loop, sum, total } = parsed;
    const raw = b;
    const slot = (t) => raw._BinaryenFunctionAddVar(func, t);
    if (copyDelta !== undefined) {
        const guard = b.getExpressionInfo(loop.body);
        const ptr = () => m.local.get(pointer, b.i32);
        raw._BinaryenBlockInsertChildAt(guard.ifTrue, 0, m.i32.store8(0, 1, m.i32.add(ptr(), m.local.get(copyDelta, b.i32)), m.i32.load8_u(0, 1, ptr())));
    }
    if (!(m.getFeatures() & b.Features.SIMD128)) {
        const copyWord = copyDelta === undefined ? undefined : (offset, input) => m.i64.store(offset, 1, m.i32.add(m.local.get(pointer, b.i32), m.local.get(copyDelta, b.i32)), m.local.get(input, b.i64));
        const tail = packedWeighted(m, slot, loop.name, expr, pointer, end, sum, total, copyWord);
        const engine = process.env["AS_SIMD_ENGINE"];
        const preset = simdTarget() === "arm64" ?
            engine === "wago" ? "defer128" : engine === "v8" || engine === "jsc" ? "defer64" : undefined : undefined;
        const schedule = process.env["AS_SIMD_ADLER_WORD_GROUP"] ?? preset;
        const wider = schedule === "16" || schedule === "defer16" || schedule === "defer64" || schedule === "defer128"
            ? packedWeighted16(m, slot, loop.name, tail, pointer, end, sum, total, schedule !== "16", copyWord)
            : tail;
        const grouped = schedule === "defer64" || schedule === "defer128"
            ? packedWeighted64(m, slot, loop.name, wider, pointer, end, sum, total, copyWord, pairedCopy)
            : wider;
        return schedule === "defer128"
            ? packedWeighted128(m, slot, loop.name, grouped, pointer, end, sum, total, copyWord, pairedCopy)
            : grouped;
    }
    const scanGroups = process.env["AS_SIMD_ADLER_SCAN_GROUPS"];
    const tunedScan = scanGroups === undefined && readOnlyGroups &&
        !(raw._BinaryenExpressionGetSideEffects(b.getFunctionInfo(func).body, m.ptr) & raw.SideEffects.WritesMemory);
    const grouped = copyDelta !== undefined || scanGroups === "1" || tunedScan
        ? groupAdler(m, slot, loop.name + ".as-simd-adler-group", pointer, end, sum, total, copyDelta)
        : 0;
    const v = (n) => m.local.get(n, b.v128), g = (n) => m.local.get(n, b.i32);
    const set = m.local.set, i = m.i32, w = m.i32x4, c = i.const;
    const input = slot(b.v128), sums = slot(b.v128), prior = slot(b.v128), weights = slot(b.v128), start = slot(b.i32);
    const coeff = (n) => m.v128.const(Array.from({ length: 16 }, (_, j) => (j % 2 ? 0 : n - (j >> 1))));
    const zero = () => m.v128.const(Array(16).fill(0));
    const hsum = (n) => i.add(i.add(w.extract_lane(v(n), 0), w.extract_lane(v(n), 1)), i.add(w.extract_lane(v(n), 2), w.extract_lane(v(n), 3)));
    const byteDot = adlerByteDotSchedule(m);
    const signed = byteDot ? slot(b.v128) : 0;
    const weighted = byteDot ? relaxedByteDotAdd(m, v(signed), m.v128.const(Array.from({ length: 16 }, (_, i) => 16 - i)), v(weights)) : w.add(w.dot_i16x8_s(m.i16x8.extend_low_i8x16_u(v(input)), coeff(16)), w.dot_i16x8_s(m.i16x8.extend_high_i8x16_u(v(input)), coeff(8)));
    const blockSum = byteDot === "both"
        ? relaxedByteDotAdd(m, v(signed), m.i8x16.splat(c(1)), w.splat(c(512)))
        : w.extadd_pairwise_i16x8_u(m.i16x8.extadd_pairwise_i8x16_u(v(input)));
    const label = loop.name + ".as-simd-weighted";
    const remain = () => i.sub(g(end), g(pointer));
    const fast = m.block(null, [
        set(start, g(pointer)),
        set(sums, zero()),
        set(prior, zero()),
        set(weights, zero()),
        m.loop(label, m.block(null, [
            set(input, m.v128.load(0, 1, g(pointer))),
            ...(copyDelta === undefined
                ? []
                : [m.v128.store(0, 1, i.add(g(pointer), g(copyDelta)), v(input))]),
            ...(byteDot ? [set(signed, signedByteBias(m, v(input)))] : []),
            set(prior, w.add(v(prior), v(sums))),
            set(sums, w.add(v(sums), blockSum)),
            set(weights, byteDot ? weighted : w.add(v(weights), weighted)),
            set(pointer, i.add(g(pointer), c(16))),
            m.br(label, i.ge_u(remain(), c(16))),
        ])),
        set(weights, w.add(v(weights), w.shl(v(prior), c(4)))),
        set(total, i.add(g(total), i.add(i.mul(i.sub(g(pointer), g(start)), g(sum)), byteDot
            ? i.add(hsum(weights), i.mul(i.shr_u(i.sub(g(pointer), g(start)), c(4)), c(17408)))
            : hsum(weights)))),
        set(sum, i.add(g(sum), hsum(sums))),
    ]);
    return m.block(null, [
        ...(grouped ? [grouped] : []),
        m.if(i.and(i.lt_u(g(pointer), g(end)), i.ge_u(remain(), c(16))), fast),
        expr,
    ]);
}
function packedWeighted(m, slot, name, original, pointer, end, sum, total, copyWord) {
    const i = m.i32, l = m.i64, c = i.const, k = l.const, set = m.local.set;
    const g = (n) => m.local.get(n, b.i32), w = (n) => m.local.get(n, b.i64);
    const input = slot(b.i64), even = slot(b.i64), pairs = slot(b.i64);
    const top = (value) => i.wrap(l.shr_u(value, k(48)));
    const mask = () => k(0x00ff00ff00ff00ffn), ones = () => k(0x0001000100010001n);
    const label = name + ".as-simd-packed-weighted";
    const remain = () => i.sub(g(end), g(pointer));
    const fast = m.loop(label, m.block(null, [
        set(input, l.load(0, 1, g(pointer))),
        ...(copyWord ? [copyWord(0, input)] : []),
        set(even, l.and(w(input), mask())),
        set(pairs, l.add(w(even), l.and(l.shr_u(w(input), k(8)), mask()))),
        set(total, i.add(g(total), i.add(i.shl(g(sum), c(3)), top(l.add(l.mul(w(even), ones()), l.mul(w(pairs), k(0x0007000500030001n))))))),
        set(sum, i.add(g(sum), top(l.mul(w(pairs), ones())))),
        set(pointer, i.add(g(pointer), c(8))),
        m.br(label, i.ge_u(remain(), c(8))),
    ]));
    return m.block(null, [
        m.if(i.and(i.lt_u(g(pointer), g(end)), i.ge_u(remain(), c(8))), fast),
        original,
    ]);
}
function packedWeighted16(m, slot, name, tail, pointer, end, sum, total, defer, copyWord) {
    const i = m.i32, l = m.i64, c = i.const, k = l.const, set = m.local.set;
    const get = (index) => m.local.get(index, b.i32);
    const word = (index) => m.local.get(index, b.i64);
    const mask = () => k(0x00ff00ff00ff00ffn), ones = () => k(0x0001000100010001n);
    const top = (value) => i.wrap(l.shr_u(value, k(48)));
    const remain = () => i.sub(get(end), get(pointer));
    const steps = [];
    const loadPairs = (offset) => {
        const input = slot(b.i64), even = slot(b.i64), pairs = slot(b.i64);
        steps.push(set(input, l.load(offset, 1, get(pointer))), ...(copyWord ? [copyWord(offset, input)] : []), set(even, l.and(word(input), mask())), set(pairs, l.add(word(even), l.and(l.shr_u(word(input), k(8)), mask()))));
        return { even, pairs };
    };
    const a = loadPairs(0), bWord = loadPairs(8), pairs = slot(b.i64);
    const even = l.add(word(a.even), word(bWord.even));
    const blockWeight = packedAdlerWeight16(m, even, word(a.pairs), word(pairs));
    const blockSum = top(l.mul(word(pairs), ones()));
    const setup = [], finish = [];
    const add = (index, value) => set(index, i.add(get(index), value));
    steps.push(set(pairs, l.add(word(a.pairs), word(bWord.pairs))));
    if (defer) {
        const start = slot(b.i32), bytes = slot(b.i32), prior = slot(b.i32), weighted = slot(b.i32);
        setup.push(set(start, get(pointer)), set(bytes, c(0)), set(prior, c(0)), set(weighted, c(0)));
        steps.push(add(prior, get(bytes)), add(weighted, blockWeight), add(bytes, blockSum));
        finish.push(add(total, i.add(i.mul(i.sub(get(pointer), get(start)), get(sum)), i.add(i.shl(get(prior), c(4)), get(weighted)))), add(sum, get(bytes)));
    }
    else {
        steps.push(add(total, i.add(i.shl(get(sum), c(4)), blockWeight)), add(sum, blockSum));
    }
    const label = name + ".as-simd-packed-weighted16";
    steps.push(add(pointer, c(16)), m.br(label, i.ge_u(remain(), c(16))));
    const fast = m.block(null, [...setup, m.loop(label, m.block(null, steps)), ...finish]);
    return m.block(null, [m.if(i.and(i.lt_u(get(pointer), get(end)), i.ge_u(remain(), c(16))), fast), tail]);
}
function packedWeighted64(m, slot, name, tail, pointer, end, sum, total, copyWord, pairedCopy) {
    const { i32: i, i64: l, local: { set } } = m;
    const c = i.const, k = l.const;
    const get = (index) => m.local.get(index, b.i32);
    const word = (index) => m.local.get(index, b.i64);
    const remain = () => i.sub(get(end), get(pointer));
    const reduce = (value) => i.wrap(l.shr_u(l.mul(value, k(0x0001000100010001n)), k(48)));
    const add = (index, value) => set(index, i.add(get(index), value));
    const start = slot(b.i32), bytes = slot(b.i32), prior = slot(b.i32), weighted = slot(b.i32);
    const pairs = slot(b.i64), firstPairs = slot(b.i64), even = slot(b.i64), earlier = slot(b.i64);
    const reduced = slot(b.i32);
    const input = slot(b.i64), inputEven = slot(b.i64);
    const paired = pairedCopy ? copyWord : undefined;
    const secondWord = paired ? slot(b.i64) : 0;
    const steps = [set(pairs, k(0)), set(firstPairs, k(0)), set(even, k(0)), set(earlier, k(0))];
    for (let offset = 0; offset < 64; offset += 8) {
        const first = offset % 16 === 0;
        const loaded = paired && !first ? secondWord : input;
        if (offset && first)
            steps.push(set(earlier, l.add(word(earlier), word(pairs))));
        if (paired) {
            if (first)
                steps.push(set(input, l.load(offset, 1, get(pointer))), set(secondWord, l.load(offset + 8, 1, get(pointer))), paired(offset, input), paired(offset + 8, secondWord));
        }
        else {
            steps.push(set(input, l.load(offset, 1, get(pointer))));
            if (copyWord)
                steps.push(copyWord(offset, input));
        }
        steps.push(set(inputEven, l.and(word(loaded), k(0x00ff00ff00ff00ffn))), set(even, l.add(word(even), word(inputEven))));
        const pairSum = l.add(word(inputEven), l.and(l.shr_u(word(loaded), k(8)), k(0x00ff00ff00ff00ffn)));
        if (first) {
            const pair = slot(b.i64);
            steps.push(set(pair, pairSum), set(firstPairs, l.add(word(firstPairs), word(pair))), set(pairs, l.add(word(pairs), word(pair))));
        }
        else {
            steps.push(set(pairs, l.add(word(pairs), pairSum)));
        }
    }
    const stride = () => k(0x0000ffff0000ffffn);
    const joint = l.add(l.mul(l.and(word(pairs), stride()), k(0x0001000700010003n)), l.mul(l.and(l.shr_u(word(pairs), k(16)), stride()), k(0x0001000500010001n)));
    const extra = reduce(l.add(word(firstPairs), l.shl(word(earlier), k(1))));
    const label = name + ".as-simd-packed-weighted64";
    steps.push(set(reduced, i.wrap(l.shr_u(joint, k(32)))), add(prior, get(bytes)), add(weighted, i.add(i.and(get(reduced), c(65535)), i.add(reduce(word(even)), i.shl(extra, c(3))))), add(bytes, i.shr_u(get(reduced), c(16))), add(pointer, c(64)), m.br(label, i.ge_u(remain(), c(64))));
    const fast = m.block(null, [
        set(start, get(pointer)), set(bytes, c(0)), set(prior, c(0)), set(weighted, c(0)),
        m.loop(label, m.block(null, steps)),
        add(total, i.add(i.mul(i.sub(get(pointer), get(start)), get(sum)), i.add(i.shl(get(prior), c(6)), get(weighted)))),
        add(sum, get(bytes)),
    ]);
    return m.block(null, [m.if(i.and(i.lt_u(get(pointer), get(end)), i.ge_u(remain(), c(64))), fast), tail]);
}
function packedWeighted128(m, slot, name, tail, pointer, end, sum, total, copyWord, pairedCopy) {
    const { i32: i, i64: l, local: { set } } = m;
    const c = i.const, k = l.const;
    const get = (index) => m.local.get(index, b.i32);
    const word = (index) => m.local.get(index, b.i64);
    const add = (index, value) => set(index, i.add(get(index), value));
    const addWord = (index, value) => set(index, l.add(word(index), value));
    const start = slot(b.i32), bytes = slot(b.i32), prior = slot(b.i32), weighted = slot(b.i32);
    const bank = () => ({ pairs: slot(b.i64), even: slot(b.i64), prior: slot(b.i64) });
    const low = bank(), high = bank();
    const input = slot(b.i64), second = pairedCopy && copyWord ? slot(b.i64) : input;
    const even = slot(b.i64), combined = slot(b.i64), reduced = slot(b.i32);
    const steps = [...Object.values(low), ...Object.values(high)].map(index => set(index, k(0)));
    const load = (index, offset) => set(index, l.load(offset, 1, get(pointer)));
    const mask = () => k(0x00ff00ff00ff00ffn);
    for (let offset = 0; offset < 64; offset += 16) {
        for (const [state, address] of [[low, offset], [high, offset + 64]]) {
            if (second !== input && copyWord) {
                steps.push(load(input, address), load(second, address + 8), copyWord(address, input), copyWord(address + 8, second));
            }
            for (const [index, at] of [[input, address], [second, address + 8]]) {
                if (second === input) {
                    steps.push(load(index, at));
                    if (copyWord)
                        steps.push(copyWord(at, index));
                }
                steps.push(set(even, l.and(word(index), mask())), addWord(state.even, word(even)), addWord(state.prior, word(state.pairs)), addWord(state.pairs, l.add(word(even), l.and(l.shr_u(word(index), k(8)), mask()))));
            }
        }
    }
    steps.push(set(combined, l.add(word(low.pairs), word(high.pairs))));
    const stride = () => k(0x0000ffff0000ffffn);
    const joint = l.add(l.mul(l.and(word(combined), stride()), k(0x0002000700020003n)), l.mul(l.and(l.shr_u(word(combined), k(16)), stride()), k(0x0002000500020001n)));
    const widenPairs = (value) => {
        const temporary = slot(b.i64);
        steps.push(set(temporary, value));
        return l.add(l.and(word(temporary), stride()), l.and(l.shr_u(word(temporary), k(16)), stride()));
    };
    const cross = widenPairs(l.add(l.add(word(low.prior), word(high.prior)), l.shl(word(low.pairs), k(3))));
    const evens = widenPairs(l.add(word(low.even), word(high.even)));
    const correction = slot(b.i64);
    const remain = () => i.sub(get(end), get(pointer));
    const label = name + ".as-simd-packed-weighted128";
    steps.push(set(correction, l.add(l.shl(cross, k(3)), evens)), set(reduced, i.wrap(l.shr_u(joint, k(32)))), add(prior, get(bytes)), add(weighted, i.add(i.and(get(reduced), c(131071)), i.add(i.wrap(word(correction)), i.wrap(l.shr_u(word(correction), k(32)))))), add(bytes, i.shr_u(get(reduced), c(17))), add(pointer, c(128)), m.br(label, i.ge_u(remain(), c(128))));
    const fast = m.block(null, [set(start, get(pointer)), set(bytes, c(0)), set(prior, c(0)), set(weighted, c(0)),
        m.loop(label, m.block(null, steps)),
        add(total, i.add(i.mul(i.sub(get(pointer), get(start)), get(sum)), i.add(i.shl(get(prior), c(7)), get(weighted)))),
        add(sum, get(bytes))]);
    return m.block(null, [m.if(i.and(i.lt_u(get(pointer), get(end)), i.ge_u(remain(), c(128))), fast), tail]);
}
