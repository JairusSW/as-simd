import b from "assemblyscript/binaryen";
import { constantF32Splat } from "./exact-float-integer.js";
const raw = b;
function unary(expr, op) {
    const node = b.getExpressionInfo(expr);
    return node.id === b.UnaryId && node.op === op ? node.value : 0;
}
function scaledHalf(m, expr, high, boost) {
    let product = unary(expr, b.TruncSatSVecF32x4ToVecI32x4);
    if (!product)
        return;
    let rounding;
    const nearest = unary(product, b.NearestVecF32x4);
    const floor = unary(product, b.FloorVecF32x4);
    if (nearest) {
        rounding = "nearest";
        product = nearest;
    }
    else {
        const biased = b.getExpressionInfo(floor || unary(product, b.TruncVecF32x4) || product);
        if (biased.id !== b.BinaryId)
            return;
        if (biased.op === b.AddVecF32x4) {
            const bias = floor ? 0.5 : -0.5;
            if (constantF32Splat(m, biased.left) === bias)
                product = biased.right;
            else if (constantF32Splat(m, biased.right) === bias)
                product = biased.left;
            else
                return;
        }
        else {
            if (floor || biased.op !== b.SubVecF32x4 || constantF32Splat(m, biased.right) !== 0.5)
                return;
            product = biased.left;
        }
        rounding = floor ? "half-up" : "truncate-biased";
    }
    const mul = b.getExpressionInfo(product);
    if (mul.id !== b.BinaryId || mul.op !== b.MulVecF32x4)
        return;
    const right = constantF32Splat(m, mul.right);
    const gain = right ?? constantF32Splat(m, mul.left);
    if (gain === undefined)
        return;
    const scaled = gain * 32768;
    if (!Number.isInteger(scaled))
        return;
    const whole = Math.trunc(scaled / 32768);
    const q15 = scaled - whole * 32768;
    if (!q15 || (whole ? !boost || Math.abs(whole) !== 1 : q15 < 0))
        return;
    const divisor = q15 & -q15;
    const period = 32768 / divisor;
    if (32768 * Math.abs(scaled / divisor) + (rounding === "nearest" ? 0 : period / 2) > 2 ** 24)
        return;
    const extended = unary(right === undefined ? mul.right : mul.left, b.ConvertSVecI32x4ToVecF32x4);
    const input = extended && unary(extended, high ? b.ExtendHighSVecI16x8ToVecI32x4 : b.ExtendLowSVecI16x8ToVecI32x4);
    return input ? { input, q15, whole, period, rounding } : undefined;
}
export function fuseFractionalQ15(m, func, expr, boost = false) {
    const pack = b.getExpressionInfo(expr);
    if (pack.op !== b.NarrowSVecI32x4ToVecI16x8)
        return expr;
    const lo = scaledHalf(m, pack.left, false, boost), hi = scaledHalf(m, pack.right, true, boost);
    if (!lo || !hi || lo.q15 !== hi.q15 || lo.whole !== hi.whole || lo.rounding !== hi.rounding)
        return expr;
    const first = b.getExpressionInfo(lo.input);
    const second = b.getExpressionInfo(hi.input);
    if ((first.id !== b.LocalGetId && (first.id !== b.LocalSetId || !first.isTee)) ||
        second.id !== b.LocalGetId || first.index !== second.index)
        return expr;
    const h = m.i16x8;
    const splat = (x) => h.splat(m.i32.const(x));
    const input = () => m.local.get(first.index, b.v128);
    const multiply = h.q15mulr_sat_s(lo.input, splat(lo.q15));
    const finish = (value) => lo.whole === 1 ? h.add_saturate_s(value, input()) :
        lo.whole === -1 ? h.sub_saturate_s(value, input()) : value;
    if (lo.rounding === "half-up")
        return finish(multiply);
    const tie = h.eq(m.v128.and(input(), splat(lo.period - 1)), splat(lo.period / 2));
    if (lo.whole && lo.rounding === "truncate-biased") {
        const positive = lo.whole === 1 ? h.gt_s(input(), splat(0)) : h.lt_s(input(), splat(0));
        return finish(h.add(multiply, m.v128.or(tie, positive)));
    }
    if (!func)
        return expr;
    const q = raw._BinaryenFunctionAddVar(func, b.v128);
    const save = m.local.tee(q, multiply, b.v128);
    const rounded = m.local.get(q, b.v128);
    if (lo.rounding === "nearest") {
        const parity = lo.whole ? m.v128.xor(rounded, input()) : rounded;
        return finish(h.sub(save, m.v128.and(tie, m.v128.and(parity, splat(1)))));
    }
    return h.add(save, m.v128.or(tie, h.gt_s(rounded, splat(0))));
}
