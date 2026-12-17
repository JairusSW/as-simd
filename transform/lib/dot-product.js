import b from "assemblyscript/binaryen";
import { binary, constant } from "./byte-loop.js";
import { integerSplat } from "./integer-splat.js";
import { vectorLoopExpressions } from "./loop-constants.js";
import { LocalReadCounts } from "./mixed-lanes.js";
import { simdTarget } from "./target.js";
import { ExpressionRewriter } from "./visitor.js";
const raw = b;
function halfwordField(m, expr) {
    let factor = 1;
    if (b.getExpressionId(expr) === b.SIMDShiftId) {
        const shift = b.getExpressionInfo(expr);
        if (shift.op !== b.ShlVecI32x4 || b.getExpressionId(shift.shift) !== b.ConstId)
            return;
        const count = b.getExpressionInfo(shift.shift).value;
        if (typeof count !== "number" || count < 0 || count > 14)
            return;
        factor = 2 ** count;
        expr = shift.vec;
    }
    const masked = binary(expr, b.AndVec128);
    if (!masked)
        return;
    let mask = integerSplat(m, masked.right, 32);
    let input = masked.left;
    if (mask === undefined) {
        mask = integerSplat(m, masked.left, 32);
        input = masked.right;
    }
    if (mask === undefined || !mask || mask > 0x7fff)
        return;
    let half = 0;
    if (b.getExpressionId(input) === b.SIMDShiftId) {
        const shift = b.getExpressionInfo(input);
        if (shift.op !== b.ShrUVecI32x4 || !constant(shift.shift, 16))
            return;
        input = shift.vec;
        half = 1;
    }
    if (b.getExpressionId(input) !== b.LocalGetId)
        return;
    return { input, local: b.getExpressionInfo(input).index, half, mask, factor };
}
export function fuseHalfwordFields(m, expr) {
    const combine = b.getExpressionInfo(expr);
    if (combine.op !== b.OrVec128 && combine.op !== b.XorVec128 && combine.op !== b.AddVecI32x4)
        return expr;
    const a = halfwordField(m, combine.left);
    const bField = a && halfwordField(m, combine.right);
    if (!a || !bField || a.local !== bField.local || a.half === bField.half)
        return expr;
    if (combine.op !== b.AddVecI32x4 && ((a.mask * a.factor) & (bField.mask * bField.factor)))
        return expr;
    const [low, high] = a.half ? [bField, a] : [a, bField];
    const input = m.v128.and(low.input, m.i32x4.splat(m.i32.const(low.mask | (high.mask << 16))));
    const pair = [low.factor & 255, low.factor >>> 8, high.factor & 255, high.factor >>> 8];
    return m.i32x4.dot_i16x8_s(input, m.v128.const([...pair, ...pair, ...pair, ...pair]));
}
export function relaxedByteDotAdd(m, input, weights, accumulator) {
    return raw._BinaryenSIMDTernary(m.ptr, b.RelaxedDotI8x16I7x16AddSToVecI32x4, input, weights, accumulator);
}
export function signedByteBias(m, input) {
    return m.v128.xor(input, m.v128.const(new Array(16).fill(128)));
}
function byteDotTarget() {
    const target = simdTarget();
    const engine = process.env["AS_SIMD_ENGINE"];
    return target === "arm64" || (target === "x64" && (engine === "v8" || engine === "jsc"));
}
export function byteDotsEnabled(m) {
    return !!(m.getFeatures() & b.Features.RelaxedSIMD) &&
        (process.env["AS_SIMD_BYTE_DOT"] ?? (byteDotTarget() ? "1" : "0")) === "1";
}
export function adlerByteDotSchedule(m) {
    if (!(m.getFeatures() & b.Features.RelaxedSIMD))
        return;
    const preset = byteDotTarget()
        ? (process.env["AS_SIMD_ENGINE"] === "jsc" ? "both" : "weights")
        : undefined;
    const mode = process.env["AS_SIMD_ADLER_BYTE_DOT"] ?? preset;
    return mode === "weights" || mode === "both" ? mode : undefined;
}
export function constantBytes(m, expr) {
    let n = b.getExpressionInfo(expr);
    if (n.id === b.GlobalGetId) {
        const global = b.getGlobalInfo(m.getGlobal(n.name));
        if (global.mutable || !global.init)
            return;
        n = b.getExpressionInfo(global.init);
    }
    const constant = n;
    if (constant.id === b.ConstId && Array.isArray(constant.value))
        return constant.value.map(byte => byte & 255);
    for (const width of [8, 16, 32]) {
        const lane = integerSplat(m, expr, width);
        if (lane !== undefined)
            return Array.from({ length: 16 }, (_, i) => (lane >>> ((i % (width / 8)) * 8)) & 255);
    }
    return undefined;
}
class DotLocalWrites extends ExpressionRewriter {
    write;
    complete = true;
    constructor(m, write) {
        super(m);
        this.write = write;
    }
    inspect(expr) { this.visit(expr); }
    visit(expr) {
        if (!expr || !this.complete)
            return expr;
        const id = b.getExpressionId(expr);
        if (!vectorLoopExpressions.has(id) && id !== b.CallId && id !== b.CallIndirectId) {
            this.complete = !(raw._BinaryenExpressionGetSideEffects(expr, this.module.ptr) & raw.SideEffects.WritesLocal);
            return expr;
        }
        return super.visit(expr);
    }
    rewrite(expr) {
        if (b.getExpressionId(expr) === b.LocalSetId)
            this.write(b.getExpressionInfo(expr));
        return expr;
    }
}
function mayWriteLocal(m, expr, index) {
    if (!(raw._BinaryenExpressionGetSideEffects(expr, m.ptr) & raw.SideEffects.WritesLocal))
        return false;
    const writes = new DotLocalWrites(m, set => { if (set.index === index)
        writes.complete = false; });
    writes.inspect(expr);
    return !writes.complete;
}
export function boundedByteLocals(m, func) {
    const info = b.getFunctionInfo(func);
    const params = b.expandType(info.params).length;
    const bounded = new Set();
    for (const [i, type] of info.vars.entries())
        if (type === b.v128)
            bounded.add(params + i);
    const writes = new DotLocalWrites(m, set => {
        if (bounded.has(set.index) && !constantBytes(m, set.value)?.every(byte => byte < 128))
            bounded.delete(set.index);
    });
    writes.inspect(info.body);
    return writes.complete ? bounded : new Set();
}
function boundedWeights(m, expr, local, lookups = true) {
    const n = b.getExpressionInfo(expr);
    const value = n.id === b.LocalSetId && n.isTee ? n.value : expr;
    const bounded = (value) => {
        const node = b.getExpressionInfo(value);
        if (node.id === b.LocalGetId && local?.(node.index))
            return true;
        const literal = node.id === b.LocalSetId && node.isTee ? node.value : value;
        return constantBytes(m, literal)?.every(byte => byte < 128) ?? false;
    };
    if (bounded(value))
        return true;
    const op = b.getExpressionInfo(value);
    if (op.id !== b.BinaryId)
        return false;
    if (op.op === b.SwizzleVecI8x16 || op.op === b.RelaxedSwizzleVecI8x16)
        return lookups && bounded(op.left);
    return (op.op === b.AndVec128 || op.op === b.MinUVecI8x16) && !!(bounded(op.left) || bounded(op.right));
}
export function strictByteDotSchedule(m) {
    if (!(m.getFeatures() & b.Features.RelaxedSIMD))
        return;
    const setting = process.env["AS_SIMD_STRICT_BYTE_DOTS"];
    if (setting !== undefined)
        return setting === "pack" || setting === "shuffle" || setting === "guard" ? setting : undefined;
    const adler = process.env["AS_SIMD_ADLER_BYTE_DOT"];
    if (process.env["AS_SIMD_BYTE_DOT"] === "1" || adler === "weights" || adler === "both")
        return;
    return simdTarget() === "x64" && process.env["AS_SIMD_ENGINE"] === "wago" ? "pack" : undefined;
}
export class StrictByteDots extends ExpressionRewriter {
    schedule;
    rewrites = 0;
    constructor(module, schedule) {
        super(module);
        this.schedule = schedule;
    }
    visit(expr) {
        if (expr && b.getExpressionId(expr) === b.BinaryId) {
            const add = b.getExpressionInfo(expr);
            if (add.op === b.AddVecI16x8) {
                const dot = b.getExpressionInfo(add.left);
                if (dot.id === b.BinaryId && dot.op === b.RelaxedDotI8x16I7x16SToVecI16x8) {
                    const unsigned = this.unsignedSamples(dot, add.right);
                    if (unsigned)
                        return this.lower(this.visit(unsigned), this.visit(dot.right), 0, true);
                }
            }
        }
        return super.visit(expr);
    }
    unsignedSamples(dot, correction) {
        const signed = b.getExpressionInfo(dot.left);
        if (signed.id !== b.BinaryId || signed.op !== b.XorVec128 ||
            !constantBytes(this.module, signed.right)?.every(byte => byte === 128))
            return 0;
        const weights = constantBytes(this.module, dot.right);
        const bias = constantBytes(this.module, correction);
        if (!weights || !bias || weights.some(byte => byte > 127))
            return 0;
        for (let i = 0; i < 16; i += 2) {
            const sum = weights[i] + weights[i + 1];
            if (sum > 128 || (bias[i] | (bias[i + 1] << 8)) !== sum * 128)
                return 0;
        }
        return signed.left;
    }
    rewrite(expr) {
        const id = b.getExpressionId(expr);
        if (id === b.BinaryId) {
            const dot = b.getExpressionInfo(expr);
            if (dot.op === b.RelaxedDotI8x16I7x16SToVecI16x8)
                return this.lowerIfBounded(expr, dot.left, dot.right, 0);
        }
        else if (id === b.SIMDTernaryId) {
            const dot = b.getExpressionInfo(expr);
            if (dot.op === b.RelaxedDotI8x16I7x16AddSToVecI32x4)
                return this.lowerIfBounded(expr, dot.a, dot.b, dot.c);
        }
        return expr;
    }
    lowerIfBounded(expr, input, weights, accumulator) {
        if (boundedWeights(this.module, weights))
            return this.lower(input, weights, accumulator, false);
        if (this.schedule !== "guard" || constantBytes(this.module, weights))
            return expr;
        return this.lower(input, weights, accumulator, false, true);
    }
    lower(input, weights, accumulator, unsigned, guard = false) {
        const m = this.module;
        const { i16x8: half, i32x4: word } = m;
        const slot = () => raw._BinaryenFunctionAddVar(this.currentFunction, b.v128);
        const get = (index) => m.local.get(index, b.v128);
        const a = slot(), bInput = slot();
        const statements = [m.local.set(a, input), m.local.set(bInput, weights)];
        let acc = accumulator;
        if (guard && accumulator) {
            const saved = slot();
            statements.push(m.local.set(saved, accumulator));
            acc = get(saved);
        }
        const extendLow = unsigned ? half.extend_low_i8x16_u : half.extend_low_i8x16_s;
        const extendHigh = unsigned ? half.extend_high_i8x16_u : half.extend_high_i8x16_s;
        const low = word.dot_i16x8_s(extendLow(get(a)), half.extend_low_i8x16_u(get(bInput)));
        const high = word.dot_i16x8_s(extendHigh(get(a)), half.extend_high_i8x16_u(get(bInput)));
        let result;
        if (accumulator && this.schedule === "shuffle") {
            const lo = slot(), hi = slot();
            statements.push(m.local.set(lo, low), m.local.set(hi, high));
            const gather = (offset) => m.i8x16.shuffle(get(lo), get(hi), Array.from({ length: 16 }, (_, i) => 8 * (i >>> 2) + offset + (i & 3)));
            result = word.add(gather(0), gather(4));
        }
        else {
            const pairs = half.narrow_i32x4_s(low, high);
            result = accumulator ? word.extadd_pairwise_i16x8_s(pairs) : pairs;
        }
        if (acc)
            result = word.add(result, acc);
        if (guard) {
            const slow = acc ? relaxedByteDotAdd(m, get(a), get(bInput), m.copyExpression(acc)) :
                raw._BinaryenBinary(m.ptr, b.RelaxedDotI8x16I7x16SToVecI16x8, get(a), get(bInput));
            result = m.if(m.i32.eqz(m.i8x16.bitmask(get(bInput))), result, slow);
        }
        this.rewrites++;
        return m.block(null, [...statements, result], b.v128);
    }
}
function byteOperands(expr) {
    const n = b.getExpressionInfo(expr);
    if (n.id === b.BinaryId && n.op === b.DotSVecI16x8ToVecI32x4)
        return n;
    const pair = n;
    if (pair.id !== b.UnaryId || pair.op !== b.ExtAddPairwiseSVecI16x8ToI32x4)
        return;
    const product = b.getExpressionInfo(pair.value);
    return product.id === b.BinaryId && product.op === b.MulVecI16x8 ? product : undefined;
}
function sourcePair(low, high) {
    const lo = b.getExpressionInfo(low);
    const hi = b.getExpressionInfo(high);
    if (lo.id !== b.UnaryId || hi.id !== b.UnaryId)
        return;
    const unsigned = lo.op === b.ExtendLowUVecI8x16ToVecI16x8;
    if (!unsigned && lo.op !== b.ExtendLowSVecI8x16ToVecI16x8)
        return;
    if (hi.op !== (unsigned ? b.ExtendHighUVecI8x16ToVecI16x8 : b.ExtendHighSVecI8x16ToVecI16x8))
        return;
    const first = b.getExpressionInfo(lo.value);
    const second = b.getExpressionInfo(hi.value);
    if (first.id === b.LocalGetId && second.id === b.LocalGetId && first.index === second.index)
        return { value: lo.value, unsigned };
    const tee = first;
    if (tee.id === b.LocalSetId && tee.isTee && second.id === b.LocalGetId && tee.index === second.index)
        return { value: lo.value, unsigned };
    return;
}
function weightConstants(m, low, high) {
    const halves = [];
    for (const [half, expr] of [low, high].entries()) {
        const extend = b.getExpressionInfo(expr);
        const extendOps = half ? [b.ExtendHighUVecI8x16ToVecI16x8, b.ExtendHighSVecI8x16ToVecI16x8] :
            [b.ExtendLowUVecI8x16ToVecI16x8, b.ExtendLowSVecI8x16ToVecI16x8];
        if (extend.id === b.UnaryId && extendOps.includes(extend.op)) {
            const bytes = constantBytes(m, extend.value)?.slice(8 * half, 8 * (half + 1));
            if (!bytes || bytes.some(v => v >= 128))
                return;
            halves.push(bytes);
            continue;
        }
        const splat = integerSplat(m, expr, 16);
        if (splat !== undefined) {
            if (splat < 0 || splat > 127)
                return;
            halves.push(new Array(8).fill(splat));
            continue;
        }
        const bytes = constantBytes(m, expr);
        if (!bytes || bytes.some((v, i) => i % 2 ? v !== 0 : v > 127))
            return;
        halves.push(bytes.filter((_, i) => i % 2 === 0));
    }
    return halves.flat();
}
function stableWeightOperand(m, first, second) {
    const weight = b.getExpressionInfo(second);
    if (weight.id !== b.LocalSetId)
        return true;
    const sample = b.getExpressionInfo(first);
    return sample.index !== weight.index && !mayWriteLocal(m, weight.value, sample.index);
}
function byteHalfDot(expr, high) {
    const dot = binary(expr, b.DotSVecI16x8ToVecI32x4);
    if (!dot && b.getExpressionId(expr) !== b.UnaryId)
        return;
    const sum = dot ? undefined : b.getExpressionInfo(expr);
    const unsignedSum = sum?.op === b.ExtAddPairwiseUVecI16x8ToI32x4;
    if (sum && (sum.id !== b.UnaryId ||
        (!unsignedSum && sum.op !== b.ExtAddPairwiseSVecI16x8ToI32x4)))
        return;
    const product = dot ?? binary(sum.value, b.MulVecI16x8);
    if (!product) {
        const op = unsignedSum
            ? high ? b.ExtMulHighUVecI16x8 : b.ExtMulLowUVecI16x8
            : high ? b.ExtMulHighSVecI16x8 : b.ExtMulLowSVecI16x8;
        const wide = binary(sum.value, op);
        if (!wide)
            return;
        return { a: wide.left, b: wide.right, signedA: !unsignedSum, signedB: !unsignedSum };
    }
    if (b.getExpressionId(product.left) !== b.UnaryId || b.getExpressionId(product.right) !== b.UnaryId)
        return;
    const left = b.getExpressionInfo(product.left);
    const right = b.getExpressionInfo(product.right);
    const signed = high ? b.ExtendHighSVecI8x16ToVecI16x8 : b.ExtendLowSVecI8x16ToVecI16x8;
    const unsigned = high ? b.ExtendHighUVecI8x16ToVecI16x8 : b.ExtendLowUVecI8x16ToVecI16x8;
    if ((left.op !== signed && left.op !== unsigned) ||
        (right.op !== signed && right.op !== unsigned))
        return;
    const signedA = left.op === signed, signedB = right.op === signed;
    if (!dot && unsignedSum === (signedA || signedB))
        return;
    return { a: left.value, b: right.value, signedA, signedB };
}
function wideByteHalfDot(m, a, c, signedA, signedB, high) {
    const half = m.i16x8;
    const extend = (value, signed) => high
        ? (signed ? half.extend_high_i8x16_s : half.extend_high_i8x16_u)(value)
        : (signed ? half.extend_low_i8x16_s : half.extend_low_i8x16_u)(value);
    return m.i32x4.dot_i16x8_s(extend(a, signedA), extend(c, signedB));
}
export class BaseByteDots extends ExpressionRewriter {
    splitHalves;
    mixed;
    rewrites = 0;
    scanned = 0;
    localReads;
    constructor(module, splitHalves, mixed = false) {
        super(module);
        this.splitHalves = splitHalves;
        this.mixed = mixed;
    }
    rewrite(expr) {
        const m = this.module;
        const sum = binary(expr, b.AddVecI32x4);
        if (!sum || b.getExpressionId(sum.left) !== b.SIMDShuffleId ||
            b.getExpressionId(sum.right) !== b.SIMDShuffleId)
            return expr;
        const first = b.getExpressionInfo(sum.left);
        const second = b.getExpressionInfo(sum.right);
        const parity = first.mask[0];
        if (parity !== 0 && parity !== 4)
            return expr;
        for (let i = 0; i < 16; i++) {
            const byte = 8 * (i >>> 2) + (i & 3);
            if (first.mask[i] !== byte + parity || second.mask[i] !== byte + 4 - parity)
                return expr;
        }
        const lo = b.getExpressionInfo(first.left);
        const hi = b.getExpressionInfo(first.right);
        const local = (value) => b.getExpressionId(value) === b.LocalGetId
            ? b.getExpressionInfo(value).index : undefined;
        if (lo.id !== b.LocalSetId || hi.id !== b.LocalSetId || !lo.isTee || !hi.isTee ||
            lo.index === hi.index || local(second.left) !== lo.index || local(second.right) !== hi.index)
            return expr;
        const low = byteHalfDot(lo.value, false), high = byteHalfDot(hi.value, true);
        if (!low || !high || low.signedA !== high.signedA || low.signedB !== high.signedB)
            return expr;
        if (!this.mixed && low.signedA !== low.signedB)
            return expr;
        if (this.splitHalves) {
            if (binary(lo.value, b.DotSVecI16x8ToVecI32x4) && binary(hi.value, b.DotSVecI16x8ToVecI32x4))
                return expr;
            const lower = wideByteHalfDot(m, low.a, low.b, low.signedA, low.signedB, false);
            const upper = wideByteHalfDot(m, high.a, high.b, high.signedA, high.signedB, true);
            this.rewrites++;
            return m.i32x4.add(m.i8x16.shuffle(m.local.tee(lo.index, lower, b.v128), m.local.tee(hi.index, upper, b.v128), Array.from(first.mask)), sum.right);
        }
        const a = local(high.a), c = local(high.b);
        const holds = (value, index) => {
            if (local(value) === index)
                return true;
            if (b.getExpressionId(value) !== b.LocalSetId)
                return false;
            const info = b.getExpressionInfo(value);
            return info.isTee && info.index === index;
        };
        if (a === undefined || c === undefined || a === lo.index || c === lo.index ||
            !holds(low.a, a) || !holds(low.b, c) || mayWriteLocal(m, low.b, a))
            return expr;
        if (this.scanned !== this.currentFunction) {
            this.scanned = this.currentFunction;
            this.localReads = new LocalReadCounts(m);
            this.localReads.scan(this.currentFunction);
        }
        if (!this.localReads?.complete || this.localReads.counts.get(lo.index) !== 1 ||
            this.localReads.counts.get(hi.index) !== 1)
            return expr;
        const result = (index, signed, odd) => {
            const input = m.local.get(index, b.v128);
            const eight = m.i32.const(8);
            if (odd)
                return (signed ? m.i16x8.shr_s : m.i16x8.shr_u)(input, eight);
            return signed ? m.i16x8.shr_s(m.i16x8.shl(input, eight), m.i32.const(8))
                : m.v128.and(input, m.i16x8.splat(m.i32.const(255)));
        };
        const capture = (value) => {
            const slot = raw._BinaryenFunctionAddVar(this.currentFunction, b.v128);
            return { slot, store: m.local.set(slot, value) };
        };
        const left = capture(low.a), right = capture(low.b);
        const dot = (odd) => m.i32x4.dot_i16x8_s(result(left.slot, low.signedA, odd), result(right.slot, low.signedB, odd));
        this.rewrites++;
        return m.block(null, [
            left.store, right.store, m.i32x4.add(dot(false), dot(true)),
        ], b.v128);
    }
}
function repeatedDifferenceScale(m, low, high) {
    const first = constantBytes(m, low), second = constantBytes(m, high);
    if (!first || !second || first.length !== 16 || second.length !== 16)
        return;
    const signed = (vector, i) => ((vector[i] | (vector[i + 1] << 8)) << 16) >> 16;
    const scale = signed(first, 0);
    if (!scale || Math.abs(scale) > 128)
        return;
    for (const vector of [first, second]) {
        for (let i = 0; i < 16; i += 2) {
            if (signed(vector, i) !== (i % 4 === 0 ? scale : -scale))
                return;
        }
    }
    return scale;
}
export function fuseByteDifferences(m, expr) {
    const narrow = b.getExpressionInfo(expr);
    if (narrow.op !== b.NarrowSVecI32x4ToVecI16x8)
        return expr;
    const low = byteOperands(narrow.left), high = byteOperands(narrow.right);
    if (!low || !high)
        return expr;
    let samples = sourcePair(low.left, high.left);
    let scale = repeatedDifferenceScale(m, low.right, high.right);
    if (!samples || scale === undefined) {
        samples = sourcePair(low.right, high.right);
        scale = repeatedDifferenceScale(m, low.left, high.left);
    }
    if (!samples || scale === undefined)
        return expr;
    const half = m.i16x8;
    const input = m.v128.xor(samples.value, half.splat(m.i32.const(0xff00)));
    const sum = samples.unsigned ? half.extadd_pairwise_i8x16_u(input) : half.extadd_pairwise_i8x16_s(input);
    const correction = (samples.unsigned ? -255 : 1) * scale;
    const scaled = scale === 1 ? sum : half.mul(sum, half.splat(m.i32.const(scale)));
    return half.add(scaled, half.splat(m.i32.const(correction)));
}
function pairCoefficients(m, expr) {
    const bytes = constantBytes(m, expr);
    if (bytes?.length === 16)
        return Array.from({ length: 8 }, (_, i) => ((bytes[2 * i] | (bytes[2 * i + 1] << 8)) << 16) >> 16);
    const splat = integerSplat(m, expr, 16);
    return splat === undefined ? undefined : new Array(8).fill((splat << 16) >> 16);
}
function bytePairInputs(m, low, high) {
    for (const [sample, weight, weightsFirst] of [[low.left, low.right, false], [low.right, low.left, true]]) {
        const node = b.getExpressionInfo(weight);
        const assignment = node.id === b.LocalSetId && node.isTee ? node : undefined;
        const first = pairCoefficients(m, assignment?.value ?? weight);
        if (!first)
            continue;
        for (const [other, coefficient] of [[high.left, high.right], [high.right, high.left]]) {
            const samples = sourcePair(sample, other);
            if (!samples)
                continue;
            const use = b.getExpressionInfo(coefficient);
            const source = b.getExpressionInfo(samples.value);
            if (assignment?.index === source.index)
                continue;
            const reuse = assignment && use.id === b.LocalGetId && use.index === assignment.index;
            if (reuse && weightsFirst && source.id === b.LocalSetId &&
                (raw._BinaryenExpressionGetSideEffects(source.value, m.ptr) & raw.SideEffects.WritesLocal))
                continue;
            const second = reuse ? first : pairCoefficients(m, coefficient);
            if (second)
                return { samples, weights: [...first, ...second], assignment, weightsFirst, source };
        }
    }
    return undefined;
}
export function fuseConstantBytePairs(m, expr) {
    const narrow = b.getExpressionInfo(expr);
    if (narrow.op !== b.NarrowSVecI32x4ToVecI16x8)
        return expr;
    const low = byteOperands(narrow.left), high = byteOperands(narrow.right);
    if (!low || !high)
        return expr;
    const plan = bytePairInputs(m, low, high);
    if (!plan)
        return expr;
    const { samples, weights, assignment, weightsFirst, source } = plan;
    const even = weights.filter((_, i) => i % 2 === 0);
    const odd = weights.filter((_, i) => i % 2 !== 0);
    const min = samples.unsigned ? 0 : -128;
    const max = samples.unsigned ? 255 : 127;
    for (let i = 0; i < 8; i++) {
        const x = even[i], y = odd[i];
        const lo = Math.min(x * min, x * max) + Math.min(y * min, y * max);
        const hi = Math.max(x * min, x * max) + Math.max(y * min, y * max);
        if (lo < -32768 || hi > 32767)
            return expr;
    }
    const half = m.i16x8;
    let input = samples.value;
    const setup = [];
    if (assignment) {
        if (!weightsFirst && source.id === b.LocalSetId) {
            setup.push(m.drop(input));
            input = m.local.get(source.index, b.v128);
        }
        setup.push(m.local.set(assignment.index, assignment.value));
    }
    const finish = (result) => setup.length ? m.block(null, [...setup, result], b.v128) : result;
    const vec = (values) => m.v128.const(values.flatMap(value => [value & 255, (value >> 8) & 255]));
    const mul = (value, factors) => {
        const factor = factors[0];
        if (factor > 0 && !(factor & (factor - 1)) && factors.every(weight => weight === factor))
            return factor === 1 ? value : half.shl(value, m.i32.const(Math.log2(factor)));
        return half.mul(value, vec(factors));
    };
    if (even.every((weight, i) => Math.abs(weight) === Math.abs(odd[i]))) {
        const subtract = even.map((weight, i) => weight !== odd[i]);
        const adjusted = subtract.some(Boolean)
            ? m.v128.xor(input, vec(subtract.map(lane => lane ? 0xff00 : 0))) : input;
        const pairs = samples.unsigned ? half.extadd_pairwise_i8x16_u(adjusted) : half.extadd_pairwise_i8x16_s(adjusted);
        const scaled = mul(pairs, even);
        const correction = even.map((weight, i) => subtract[i] ? (samples.unsigned ? -255 : 1) * weight : 0);
        return finish(correction.some(Boolean) ? half.add(scaled, vec(correction)) : scaled);
    }
    const left = (value) => samples.unsigned
        ? m.v128.and(value, half.splat(m.i32.const(255))) : half.shr_s(half.shl(value, m.i32.const(8)), m.i32.const(8));
    const right = (value) => (samples.unsigned ? half.shr_u : half.shr_s)(value, m.i32.const(8));
    if (even.every(weight => weight === 0))
        return finish(mul(right(input), odd));
    if (odd.every(weight => weight === 0))
        return finish(mul(left(input), even));
    const reuse = m.local.get(source.index, b.v128);
    return finish(half.add(mul(left(input), even), mul(right(reuse), odd)));
}
export function fuseNarrowByteDots(m, expr, local, lookups = true) {
    const narrow = b.getExpressionInfo(expr);
    if (narrow.op !== b.NarrowSVecI32x4ToVecI16x8)
        return expr;
    const low = byteOperands(narrow.left), high = byteOperands(narrow.right);
    if (!low || !high)
        return expr;
    const samples = sourcePair(low.left, high.left);
    if (!samples)
        return expr;
    const coefficients = weightConstants(m, low.right, high.right);
    const weights = coefficients ? { value: m.v128.const(coefficients), unsigned: true } :
        sourcePair(low.right, high.right);
    if (!weights || !boundedWeights(m, weights.value, local, lookups))
        return expr;
    if (!coefficients && !stableWeightOperand(m, samples.value, weights.value))
        return expr;
    if (samples.unsigned && (!coefficients || coefficients.some((c, i) => i % 2 === 0 && c + coefficients[i + 1] > 128)))
        return expr;
    const input = samples.unsigned ? signedByteBias(m, samples.value) : samples.value;
    const dot = raw._BinaryenBinary(m.ptr, b.RelaxedDotI8x16I7x16SToVecI16x8, input, weights.value);
    if (!samples.unsigned)
        return dot;
    const corrections = coefficients.flatMap((c, i, all) => {
        if (i % 2)
            return [];
        const bias = (c + all[i + 1]) * 128;
        return [bias & 255, bias >>> 8];
    });
    return m.i16x8.add(dot, m.v128.const(corrections));
}
export function widenRelaxedByteDots(m, expr, local, lookups = true) {
    const sum = b.getExpressionInfo(expr);
    if (sum.op !== b.ExtAddPairwiseSVecI16x8ToI32x4)
        return expr;
    const dot = b.getExpressionInfo(sum.value);
    if (dot.id !== b.BinaryId || dot.op !== b.RelaxedDotI8x16I7x16SToVecI16x8 ||
        !boundedWeights(m, dot.right, local, lookups))
        return expr;
    return relaxedByteDotAdd(m, dot.left, dot.right, m.i32x4.splat(m.i32.const(0)));
}
export function accumulateRelaxedByteDots(m, expr, local, lookups = true) {
    const add = b.getExpressionInfo(expr);
    if (add.op !== b.AddVecI32x4)
        return expr;
    for (const [operand, acc, accFirst] of [[add.left, add.right, false], [add.right, add.left, true]]) {
        const dot = b.getExpressionInfo(operand);
        if (dot.id !== b.SIMDTernaryId || dot.op !== b.RelaxedDotI8x16I7x16AddSToVecI32x4 ||
            integerSplat(m, dot.c, 32) !== 0 || !boundedWeights(m, dot.b, local, lookups))
            continue;
        if (accFirst) {
            const read = b.getExpressionInfo(acc);
            if (read.id !== b.LocalGetId || mayWriteLocal(m, operand, read.index))
                continue;
        }
        return relaxedByteDotAdd(m, dot.a, dot.b, acc);
    }
    return expr;
}
class IndependentDotInputs extends ExpressionRewriter {
    accumulator;
    independent = true;
    constructor(m, accumulator) {
        super(m);
        this.accumulator = accumulator;
    }
    check(expr) {
        this.visit(expr);
        return this.independent;
    }
    visit(expr) {
        if (!expr || !this.independent)
            return expr;
        const id = b.getExpressionId(expr);
        if (!vectorLoopExpressions.has(id) || id === b.BreakId || id === b.SwitchId || id === b.ReturnId) {
            this.independent = false;
            return expr;
        }
        if (id === b.LocalGetId || id === b.LocalSetId) {
            const access = b.getExpressionInfo(expr);
            if (access.index === this.accumulator) {
                this.independent = false;
                return expr;
            }
        }
        return super.visit(expr);
    }
    rewrite(expr) { return expr; }
}
export function splitByteDotLoop(m, func, expr, local) {
    const node = (id, expr) => expr !== 0 && b.getExpressionId(expr) === id;
    const loop = b.getExpressionInfo(expr);
    if (!node(b.IfId, loop.body))
        return expr;
    const guard = b.getExpressionInfo(loop.body);
    if (guard.ifFalse || !node(b.BlockId, guard.ifTrue))
        return expr;
    const body = b.getExpressionInfo(guard.ifTrue);
    const back = body.children.at(-1) ?? 0;
    if (!node(b.BreakId, back))
        return expr;
    const branch = b.getExpressionInfo(back);
    if (branch.name !== loop.name || branch.condition || branch.value)
        return expr;
    const steps = body.children.slice(0, -1);
    const first = steps[0];
    if (!node(b.LocalSetId, first))
        return expr;
    const write = b.getExpressionInfo(first);
    if (write.isTee)
        return expr;
    const dot = (value) => {
        if (!node(b.SIMDTernaryId, value))
            return;
        const info = b.getExpressionInfo(value);
        return info.op === b.RelaxedDotI8x16I7x16AddSToVecI32x4 ? info : undefined;
    };
    const outer = dot(write.value);
    const inner = outer && dot(outer.c);
    if (!inner || !outer || !node(b.LocalGetId, inner.c) ||
        b.getExpressionInfo(inner.c).index !== write.index ||
        !boundedWeights(m, inner.b, local) || !boundedWeights(m, outer.b, local))
        return expr;
    const effects = new IndependentDotInputs(m, write.index);
    if (![guard.condition, outer.a, outer.b, inner.a, inner.b, ...steps.slice(1)].every(value => effects.check(value)))
        return expr;
    const accum = (i) => m.local.get(i, b.v128);
    const other = raw._BinaryenFunctionAddVar(func, b.v128);
    const next = m.block(body.name, [
        m.local.set(other, relaxedByteDotAdd(m, outer.a, outer.b, accum(other))),
        m.local.set(write.index, relaxedByteDotAdd(m, inner.a, inner.b, accum(write.index))),
        ...steps.slice(1), back,
    ]);
    return m.block(null, [
        m.local.set(other, m.i32x4.splat(m.i32.const(0))),
        m.loop(loop.name, m.if(guard.condition, next)),
        m.local.set(write.index, m.i32x4.add(accum(write.index), accum(other))),
    ]);
}
function signedLaneRange(expr) {
    const node = b.getExpressionInfo(expr);
    if (node.id === b.LocalSetId && node.isTee)
        return signedLaneRange(node.value);
    if (node.id === b.UnaryId || node.id === b.SIMDLoadId) {
        switch (node.op) {
            case b.ExtendLowSVecI8x16ToVecI16x8:
            case b.ExtendHighSVecI8x16ToVecI16x8:
            case b.Load8x8SVec128:
                return [-128, 127];
            case b.ExtendLowUVecI8x16ToVecI16x8:
            case b.ExtendHighUVecI8x16ToVecI16x8:
            case b.Load8x8UVec128:
                return [0, 255];
            case b.SplatVecI16x8: {
                const scalar = b.getExpressionInfo(node.value);
                if (scalar.id === b.ConstId && typeof scalar.value === "number") {
                    const lane = (scalar.value << 16) >> 16;
                    return [lane, lane];
                }
            }
        }
    }
    return [-32768, 32767];
}
export function fusePairwiseProduct(module, reduction, expr) {
    const signed = reduction.op === b.ExtAddPairwiseSVecI16x8ToI32x4;
    if (!signed && reduction.op !== b.ExtAddPairwiseUVecI16x8ToI32x4)
        return expr;
    const mul = b.getExpressionInfo(reduction.value);
    if (mul.id !== b.BinaryId || mul.op !== b.MulVecI16x8)
        return expr;
    const [leftMin, leftMax] = signedLaneRange(mul.left);
    const [rightMin, rightMax] = signedLaneRange(mul.right);
    const products = [
        leftMin * rightMin,
        leftMin * rightMax,
        leftMax * rightMin,
        leftMax * rightMax,
    ];
    if (Math.min(...products) < (signed ? -32768 : 0) ||
        Math.max(...products) > (signed ? 32767 : 65535))
        return expr;
    return module.i32x4.dot_i16x8_s(mul.left, mul.right);
}
