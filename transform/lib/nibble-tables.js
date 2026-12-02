import b from "assemblyscript/binaryen";
const one = 1n << 128n;
const bits = (f) => Array.from({ length: 128 }, (_, i) => f(i));
const identity = bits((i) => 1n << BigInt(i));
function tables(value) {
    const result = [new Array(16).fill(0), new Array(16).fill(0)];
    for (let i = 0; i < 128; i++) {
        const start = i & ~7;
        const inputs = value[i] & ~one;
        if (inputs & ~(255n << BigInt(start)))
            return;
        const mask = Number(inputs >> BigInt(start));
        const invert = Number(!!(value[i] & one));
        if (i >= 8) {
            const first = value[i % 8];
            if ((first & one) !== (value[i] & one) ||
                (first & ~one) << BigInt(i & ~7) !== inputs)
                return;
            continue;
        }
        for (let x = 0; x < 16; x++) {
            for (let half = 0; half < 2; half++) {
                let p = x & (mask >>> (half * 4));
                p ^= p >>> 2;
                p ^= p >>> 1;
                const bias = half === i >>> 2 ? invert : 0;
                result[half][x] |= ((p & 1) ^ bias) << i;
            }
        }
    }
    return result;
}
function load(expr) {
    if (b.getExpressionId(expr) !== b.LoadId)
        return false;
    const n = b.getExpressionInfo(expr);
    return (n.type === b.v128 &&
        n.bytes === 16 &&
        b.getExpressionId(n.ptr) === b.LocalGetId);
}
export function nibbleTableStore(m, func, expr) {
    if (b.getExpressionId(expr) !== b.StoreId)
        return 0;
    const store = b.getExpressionInfo(expr);
    if (store.bytes !== 16)
        return 0;
    let anchor = 0, shifts = 0;
    const locals = new Map();
    let remaining = 256;
    function evaluate(expr) {
        if (--remaining < 0)
            return;
        const n = b.getExpressionInfo(expr);
        if (n.id === b.LoadId ||
            (n.id === b.BinaryId &&
                n.op === b.XorVec128 &&
                load(n.left) &&
                load(n.right))) {
            if (anchor || (n.id === b.LoadId && !load(expr)))
                return;
            anchor = expr;
            return identity;
        }
        switch (n.id) {
            case b.BlockId: {
                let v;
                for (const child of n.children) {
                    v = evaluate(child);
                    if (!v)
                        return;
                }
                return v;
            }
            case b.LocalGetId:
                return locals.get(n.index);
            case b.LocalSetId: {
                const s = n;
                const v = evaluate(s.value);
                if (v)
                    locals.set(s.index, v);
                return v;
            }
            case b.ConstId: {
                if (n.type !== b.v128)
                    return;
                const bytes = n.value;
                return bits((i) => (bytes[i >>> 3] & (1 << (i & 7)) ? one : 0n));
            }
            case b.UnaryId: {
                const u = n;
                if (u.op !== b.SplatVecI8x16 ||
                    b.getExpressionId(u.value) !== b.ConstId)
                    return;
                const byte = b.getExpressionInfo(u.value)
                    .value;
                return bits((i) => (byte & (1 << (i & 7)) ? one : 0n));
            }
            case b.SIMDShiftId: {
                const s = n;
                if (![
                    b.ShlVecI64x2,
                    b.ShrUVecI64x2,
                    b.ShlVecI8x16,
                    b.ShrUVecI8x16,
                    b.ShrSVecI8x16,
                ].includes(s.op) ||
                    b.getExpressionId(s.shift) !== b.ConstId)
                    return;
                const v = evaluate(s.vec);
                if (!v)
                    return;
                const width = s.op === b.ShlVecI64x2 || s.op === b.ShrUVecI64x2 ? 64 : 8;
                const count = b.getExpressionInfo(s.shift).value &
                    (width - 1);
                const left = s.op === b.ShlVecI64x2 || s.op === b.ShlVecI8x16;
                shifts++;
                return bits((i) => {
                    const j = i + (left ? -count : count);
                    const start = i & -width;
                    if (j >= start && j < start + width)
                        return v[j];
                    return s.op === b.ShrSVecI8x16 ? v[start + width - 1] : 0n;
                });
            }
            case b.BinaryId: {
                const s = n;
                if (![b.AndVec128, b.OrVec128, b.XorVec128, b.AddVecI8x16].includes(s.op))
                    return;
                const x = evaluate(s.left);
                if (!x)
                    return;
                const y = evaluate(s.right);
                if (!y)
                    return;
                if (s.op === b.AddVecI8x16) {
                    if (!x.every((bit, i) => bit === y[i]))
                        return;
                    shifts++;
                    return bits((i) => ((i & 7) === 0 ? 0n : x[i - 1]));
                }
                const out = [];
                for (let i = 0; i < 128; i++) {
                    const a = x[i], c = y[i];
                    if (s.op === b.XorVec128)
                        out.push(a ^ c);
                    else if (a === c)
                        out.push(a);
                    else if (a === 0n || c === 0n)
                        out.push(s.op === b.AndVec128 ? 0n : a | c);
                    else if (a === one || c === one)
                        out.push(s.op === b.OrVec128 ? one : a === one ? c : a);
                    else
                        return;
                }
                return out;
            }
            default:
                return;
        }
    }
    const v = evaluate(store.value);
    if (!v || !anchor || shifts < 6)
        return 0;
    const output = tables(v);
    if (!output)
        return 0;
    const saved = [];
    for (const [index, value] of locals) {
        const t = tables(value);
        if (!t)
            return 0;
        saved.push({ index, t });
    }
    const raw = b;
    const input = raw._BinaryenFunctionAddVar(func, b.v128);
    const get = () => m.local.get(input, b.v128);
    const mask = () => m.v128.const(Array(16).fill(15));
    const lookup = ([low, high]) => {
        const usedBits = (table) => table.reduce((a, x) => a | x, 0);
        const combine = usedBits(low) & usedBits(high) ? m.v128.xor : m.v128.or;
        return combine(m.i8x16.swizzle(m.v128.const(low), m.v128.and(get(), mask())), m.i8x16.swizzle(m.v128.const(high), m.v128.and(m.i16x8.shr_u(get(), m.i32.const(4)), mask())));
    };
    const value = m.block(null, [
        m.local.set(input, m.copyExpression(anchor)),
        ...saved.map(({ index, t }) => m.local.set(index, lookup(t))),
        lookup(output),
    ], b.v128);
    const copy = m.copyExpression(expr);
    b._BinaryenStoreSetValue(copy, value);
    return copy;
}
