import b from "assemblyscript/binaryen";
import { integerConstantValue } from "./swar.js";
import { vectorLoopExpressions } from "./loop-constants.js";
import { ExpressionRewriter } from "./visitor.js";
import { simdTarget } from "./target.js";
const raw = b;
export function popcountLoadSchedule(speedBuild) {
    const setting = process.env["AS_SIMD_POPCOUNT_LOADS"];
    if (setting !== undefined)
        return setting === "1" ? "all" : setting === "expose" ? "expose" : undefined;
    if (!speedBuild || simdTarget() !== "x64")
        return;
    const engine = process.env["AS_SIMD_ENGINE"];
    if (engine === "wago")
        return "all";
    if (engine === "v8" || engine === "jsc")
        return "single";
    return undefined;
}
export function exposeLanePopcountInputs(m) {
    const functions = new Map();
    class Sites extends ExpressionRewriter {
        rewrite(expr) {
            if (b.getExpressionId(expr) !== b.UnaryId)
                return expr;
            const { op } = b.getExpressionInfo(expr);
            const shape = op === b.PopcntVecI8x16 ? 1 :
                op === b.ExtAddPairwiseUVecI8x16ToI16x8 || op === b.ExtAddPairwiseSVecI8x16ToI16x8 ? 2 :
                    op === b.ExtAddPairwiseUVecI16x8ToI32x4 || op === b.ExtAddPairwiseSVecI16x8ToI32x4 ? 4 : 0;
            if (shape)
                functions.set(this.currentFunction, (functions.get(this.currentFunction) ?? 0) | shape);
            return expr;
        }
    }
    new Sites(m).run();
    for (const [func, shape] of functions) {
        if (shape !== 7)
            continue;
        m.runPassesOnFunction(func, ["ssa", "precompute-propagate", "simplify-locals", "dce", "vacuum"]);
        m.optimizeFunction(func);
    }
}
function lowWords(expr) {
    const mask = b.getExpressionInfo(expr);
    if (mask.id === b.UnaryId) {
        const splat = mask;
        return splat.op === b.SplatVecI64x2 && integerConstantValue(splat.value, 64) === 0xffffffffn;
    }
    if (mask.id !== b.ConstId || mask.type !== b.v128)
        return false;
    return mask.value.every((x, i) => x === ((i & 4) ? 0 : 255));
}
export function lanePopcount(m, func, expr, inputs) {
    const mask = b.getExpressionInfo(expr);
    if (mask.op !== b.AndVec128)
        return expr;
    const sumExpr = lowWords(mask.right) ? mask.left : lowWords(mask.left) ? mask.right : 0;
    if (!sumExpr)
        return expr;
    const sum = b.getExpressionInfo(sumExpr);
    if (sum.id !== b.BinaryId || sum.op !== b.AddVecI64x2)
        return expr;
    const down = b.getExpressionInfo(sum.right);
    const words = b.getExpressionInfo(sum.left);
    if (words.id !== b.LocalSetId || !words.isTee || down.id !== b.SIMDShiftId ||
        down.op !== b.ShrUVecI64x2 || integerConstantValue(down.shift, 32) !== 32n)
        return expr;
    const read = b.getExpressionInfo(down.vec);
    if (read.id !== b.LocalGetId || read.index !== words.index)
        return expr;
    const wordSum = b.getExpressionInfo(words.value);
    if (wordSum.id !== b.UnaryId || ![b.ExtAddPairwiseUVecI16x8ToI32x4, b.ExtAddPairwiseSVecI16x8ToI32x4].includes(wordSum.op))
        return expr;
    const halfSum = b.getExpressionInfo(wordSum.value);
    if (halfSum.id !== b.UnaryId || ![b.ExtAddPairwiseUVecI8x16ToI16x8, b.ExtAddPairwiseSVecI8x16ToI16x8].includes(halfSum.op))
        return expr;
    const bits = b.getExpressionInfo(halfSum.value);
    if (bits.id !== b.UnaryId || bits.op !== b.PopcntVecI8x16)
        return expr;
    const saved = raw._BinaryenFunctionAddVar(func, b.v128);
    raw._BinaryenUnarySetValue(halfSum.value, m.local.tee(saved, bits.value, b.v128));
    const count = (index) => m.i64.popcnt(m.i64x2.extract_lane(m.local.get(saved, b.v128), index));
    const result = m.block(null, [
        m.drop(sum.left),
        m.i64x2.replace_lane(m.i64x2.splat(count(0)), 1, count(1)),
    ], b.v128);
    inputs.set(result, { saved, source: bits.value, wordLocal: words.index });
    return result;
}
class LocalRead extends ExpressionRewriter {
    indices;
    found = false;
    constructor(module, indices) {
        super(module);
        this.indices = indices;
    }
    exists(body) {
        this.visit(body);
        return this.found;
    }
    visit(expr) {
        if (!expr || this.found)
            return expr;
        const id = b.getExpressionId(expr);
        if (id === b.NopId || id === b.UnreachableId)
            return expr;
        let info;
        try {
            info = b.getExpressionInfo(expr);
        }
        catch {
            this.found = true;
            return expr;
        }
        if (!vectorLoopExpressions.has(info.id) ||
            (info.id === b.LocalGetId && this.indices.includes(info.index))) {
            this.found = true;
            return expr;
        }
        return super.visit(expr);
    }
    rewrite(expr) { return expr; }
}
function wordInput(expr) {
    const load = (value) => {
        const n = b.getExpressionInfo(value);
        return n.id === b.LoadId && n.type === b.v128 && n.bytes === 16 && !n.isAtomic &&
            n.offset >= 0 && n.offset <= 0xfffffff7 ? n : undefined;
    };
    const direct = load(expr);
    if (direct)
        return direct;
    const binary = b.getExpressionInfo(expr);
    if (binary.id !== b.BinaryId ||
        ![b.AndVec128, b.OrVec128, b.XorVec128, b.AndNotVec128].includes(binary.op))
        return;
    const left = load(binary.left), right = load(binary.right);
    if (left && right)
        return { op: binary.op, left, right };
    return undefined;
}
function wordPopcounts(m, func, store, input) {
    const dst = raw._BinaryenFunctionAddVar(func, b.i32);
    const statements = [m.local.set(dst, store.ptr)];
    const read = (load) => {
        const ptr = raw._BinaryenFunctionAddVar(func, b.i32);
        statements.push(m.local.set(ptr, load.ptr));
        return [0, 8].map(offset => {
            const slot = raw._BinaryenFunctionAddVar(func, b.i64);
            const value = m.i64.load(load.offset + offset, Math.min(load.align, 8), m.local.get(ptr, b.i32));
            statements.push(m.local.set(slot, value));
            return m.local.get(slot, b.i64);
        });
    };
    let words;
    if ("op" in input) {
        const left = read(input.left), right = read(input.right);
        words = left.map((word, lane) => {
            if (input.op === b.XorVec128)
                return m.i64.xor(word, right[lane]);
            if (input.op === b.OrVec128)
                return m.i64.or(word, right[lane]);
            const other = input.op === b.AndNotVec128 ? m.i64.xor(right[lane], m.i64.const(-1, -1)) : right[lane];
            return m.i64.and(word, other);
        });
    }
    else
        words = read(input);
    for (const lane of [1, 0]) {
        statements.push(m.i64.store(store.offset + 8 * lane, Math.min(store.align, 8), m.local.get(dst, b.i32), m.i64.popcnt(words[lane])));
    }
    return m.block(null, statements);
}
export function storeLanePopcounts(m, func, expr, inputs, scalarLoads) {
    const store = b.getExpressionInfo(expr);
    const input = inputs.get(store.value);
    if (!input || store.bytes !== 16 || store.isAtomic || store.offset < 0 ||
        store.offset > 0xfffffff7 || (m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory)) ||
        m.getMemoryInfo().shared)
        return expr;
    if ((scalarLoads === "all" || scalarLoads === "single") && !(m.getFeatures() & b.Features.SharedEverything)) {
        const original = b.getExpressionInfo(input.source);
        const tee = original.id === b.LocalSetId && original.isTee;
        const direct = wordInput(tee ? original.value : input.source);
        const removed = tee ? [input.wordLocal, original.index] : [input.wordLocal];
        if (direct && (scalarLoads === "all" || !("op" in direct)) &&
            !new LocalRead(m, removed).exists(b.getFunctionInfo(func).body))
            return wordPopcounts(m, func, store, direct);
    }
    const block = b.getExpressionInfo(store.value);
    const dst = raw._BinaryenFunctionAddVar(func, b.i32);
    const write = (lane) => m.i64.store(store.offset + 8 * lane, Math.min(8, store.align), m.local.get(dst, b.i32), m.i64.popcnt(m.i64x2.extract_lane(m.local.get(input.saved, b.v128), lane)));
    return m.block(null, [m.local.set(dst, store.ptr), block.children[0], write(1), write(0)]);
}
