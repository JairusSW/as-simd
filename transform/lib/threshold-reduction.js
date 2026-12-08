import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
const raw = b;
const op = (expr, expected) => {
    const n = b.getExpressionInfo(expr);
    return n.id === b.BinaryId && n.op === expected ? n : undefined;
};
export function shareByteThreshold(m, func, first, next) {
    if (b.getExpressionId(first) !== b.IfId || b.getExpressionId(next) !== b.IfId)
        return false;
    const ascii = b.getExpressionInfo(first);
    const gate = b.getExpressionInfo(next);
    if (ascii.id !== b.IfId ||
        ascii.ifFalse ||
        gate.id !== b.IfId ||
        !leavesBranch(ascii.ifTrue))
        return false;
    const compare = b.getExpressionInfo(ascii.condition);
    let bits = 0;
    if (compare.id === b.UnaryId && compare.op === b.EqZInt32)
        bits = compare.value;
    else if (compare.id === b.BinaryId && compare.op === b.EqInt32) {
        const { left, right } = compare;
        const isZero = (v) => {
            const n = b.getExpressionInfo(v);
            return n.id === b.ConstId && n.value === 0;
        };
        bits = isZero(right) ? left : isZero(left) ? right : 0;
    }
    if (!bits)
        return false;
    const bitmask = b.getExpressionInfo(bits);
    const invalid = b.getExpressionInfo(gate.condition);
    if (bitmask.id !== b.UnaryId ||
        bitmask.op !== b.BitmaskVecI8x16 ||
        invalid.id !== b.UnaryId ||
        invalid.op !== b.AnyTrueVec128)
        return false;
    const sub = op(invalid.value, b.SubSatUVecI8x16);
    if (!sub || !op(sub.left, b.MaxUVecI8x16))
        return false;
    const used = new Set();
    let budget = 15;
    function pair(or, max) {
        if (--budget < 0)
            return 0;
        const union = op(or, b.OrVec128);
        const highest = op(max, b.MaxUVecI8x16);
        if (union && highest) {
            const a = pair(union.left, highest.left);
            const c = a && pair(union.right, highest.right);
            return c ? m.i8x16.max_u(a, c) : 0;
        }
        const seen = b.getExpressionInfo(or);
        const read = b.getExpressionInfo(max);
        if (read.id !== b.LocalGetId ||
            read.index !== seen.index ||
            used.has(read.index))
            return 0;
        if (seen.id === b.LocalSetId && seen.isTee) {
            const load = b.getExpressionInfo(seen.value);
            if (load.id !== b.LoadId || load.type !== b.v128 || load.isAtomic)
                return 0;
            if (!loadAddress(load.ptr))
                return 0;
        }
        else if (seen.id !== b.LocalGetId)
            return 0;
        used.add(read.index);
        return or;
    }
    const maximum = pair(bitmask.value, sub.left);
    if (!maximum)
        return false;
    const local = raw._BinaryenFunctionAddVar(func, b.v128);
    raw._BinaryenUnarySetValue(bits, m.local.tee(local, maximum, b.v128));
    raw._BinaryenBinarySetLeft(invalid.value, m.local.get(local, b.v128));
    return true;
}
function leavesBranch(expr) {
    const then = b.getExpressionId(expr) === b.BlockId
        ? b.getExpressionInfo(expr)
        : undefined;
    if (then?.name)
        return false;
    const last = then ? then.children.at(-1) : expr;
    if (!last)
        return false;
    const id = b.getExpressionId(last);
    if (id === b.ReturnId)
        return true;
    if (id !== b.BreakId)
        return false;
    const exit = b.getExpressionInfo(last);
    return !exit.condition;
}
function loadAddress(expr, fuel = 8) {
    if (!fuel)
        return false;
    const n = b.getExpressionInfo(expr);
    if (n.id === b.LocalGetId || n.id === b.ConstId)
        return n.type === b.i32;
    if (n.id === b.LocalSetId && n.type === b.i32)
        return loadAddress(n.value, fuel - 1);
    return (n.id === b.BinaryId &&
        n.op === b.AddInt32 &&
        loadAddress(n.left, fuel - 1) &&
        loadAddress(n.right, fuel - 1));
}
const maskWidths = new Map([
    [b.BitmaskVecI8x16, 1],
    [b.BitmaskVecI16x8, 2],
    [b.BitmaskVecI32x4, 4],
    [b.BitmaskVecI64x2, 8],
]);
export class SignTests extends ExpressionRewriter {
    rewrites = 0;
    rewrite(expr) {
        const id = b.getExpressionId(expr);
        let mask;
        let equal;
        if (id === b.UnaryId) {
            const n = b.getExpressionInfo(expr);
            if (n.op !== b.EqZInt32)
                return expr;
            mask = n.value;
            equal = true;
        }
        else if (id === b.BinaryId) {
            const n = b.getExpressionInfo(expr);
            if (n.op !== b.EqInt32 && n.op !== b.NeInt32)
                return expr;
            const zero = (value) => {
                if (b.getExpressionId(value) !== b.ConstId)
                    return false;
                return b.getExpressionInfo(value).value === 0;
            };
            mask = zero(n.right) ? n.left : zero(n.left) ? n.right : 0;
            if (!mask)
                return expr;
            equal = n.op === b.EqInt32;
        }
        else
            return expr;
        if (b.getExpressionId(mask) !== b.UnaryId)
            return expr;
        const n = b.getExpressionInfo(mask);
        const width = maskWidths.get(n.op);
        if (!width)
            return expr;
        const m = this.module;
        const sign = m.v128.const(Array.from({ length: 16 }, (_, i) => ((i + 1) % width === 0 ? 128 : 0)));
        const any = m.v128.any_true(m.v128.and(n.value, sign));
        this.rewrites++;
        return equal ? m.i32.eqz(any) : any;
    }
}
