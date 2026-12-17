import { simdTarget } from "./target.js";
import b from "assemblyscript/binaryen";
import { integerConstantValue } from "./swar.js";
import { ExpressionRewriter } from "./visitor.js";
const one = 1n << 512n;
const nibbleMask = 0xffffn;
const bits = (f) => Array.from({ length: 128 }, (_, i) => f(i));
const planes = [0xaaaan, 0xccccn, 0xf0f0n, 0xff00n];
const identity = bits((i) => planes[i & 3] << BigInt((i >>> 2) * 16));
function nibbleGate(a, b, or) {
    const inputs = (a | b) & ~one;
    const shift = BigInt(((inputs.toString(16).length - 1) >>> 2) * 16);
    const mask = nibbleMask << shift;
    if (inputs & ~mask)
        return;
    const av = ((a & mask) >> shift) ^ (a & one ? nibbleMask : 0n);
    const bv = ((b & mask) >> shift) ^ (b & one ? nibbleMask : 0n);
    const out = or ? av | bv : av & bv;
    return out & 1n ? one | ((out ^ nibbleMask) << shift) : out << shift;
}
function tables(value) {
    const result = [new Array(16).fill(0), new Array(16).fill(0)];
    for (let i = 0; i < 128; i++) {
        const shift = BigInt((i >>> 3) * 32);
        const inputs = value[i] & ~one;
        if (inputs & ~(0xffffffffn << shift))
            return;
        const normalized = (inputs >> shift) | (value[i] & one);
        if (i >= 8) {
            if (normalized !== value[i & 7])
                return;
            continue;
        }
        for (let half = 0; half < 2; half++) {
            const table = Number((inputs >> BigInt(16 * half)) & nibbleMask);
            const bias = half === i >>> 2 && value[i] & one ? 1 : 0;
            for (let x = 0; x < 16; x++)
                result[half][x] |= (((table >>> x) & 1) ^ bias) << i;
        }
    }
    return result;
}
function load(expr, scalar) {
    if (b.getExpressionId(expr) !== b.LoadId)
        return false;
    const n = b.getExpressionInfo(expr);
    return (n.type === (scalar ? b.i64 : b.v128) &&
        n.bytes === (scalar ? 8 : 16) &&
        b.getExpressionType(n.ptr) === b.i32 &&
        b.getExpressionId(n.ptr) === b.LocalGetId);
}
function storeValue(m, expr, value) {
    const copy = m.copyExpression(expr);
    b._BinaryenStoreSetValue(copy, value);
    return copy;
}
export function nibbleTableStore(m, func, expr) {
    if (b.getExpressionId(expr) !== b.StoreId)
        return 0;
    const store = b.getExpressionInfo(expr);
    const scalar = store.bytes === 8 && b.getExpressionType(store.value) === b.i64;
    if (!scalar && store.bytes !== 16)
        return 0;
    const value = synthesize(m, func, store.value, scalar, "table");
    return value ? storeValue(m, expr, value) : 0;
}
export class PackedByteMaps extends ExpressionRewriter {
    rewrites = 0;
    rewrite(expr) {
        return expr;
    }
    visit(expr) {
        if (!expr)
            return expr;
        const id = b.getExpressionId(expr);
        if (id === b.StoreId || id === b.LocalSetId) {
            const node = b.getExpressionInfo(expr);
            const store = id === b.StoreId ? node : undefined;
            if ((!store || (!store.isAtomic && store.bytes === 8)) && b.getExpressionType(node.value) === b.i64) {
                const value = synthesize(this.module, this.currentFunction, node.value, true, "word");
                if (value) {
                    this.rewrites++;
                    if (store)
                        return storeValue(this.module, expr, value);
                    const { isTee, index } = node;
                    return isTee ? this.module.local.tee(index, value, b.i64) : this.module.local.set(index, value);
                }
            }
        }
        return super.visit(expr);
    }
}
const repeatByte = 0x0101010101010101n;
function packedBytePlan([low, high]) {
    const bias = low[0] ^ high[0];
    const columns = Array.from({ length: 8 }, (_, i) => {
        const half = i < 4 ? low : high;
        return half[1 << (i & 3)] ^ half[0];
    });
    for (const [half, table] of [low, high].entries()) {
        for (let x = 0; x < 16; x++) {
            let expected = table[0];
            for (let i = 0; i < 4; i++) {
                if (x & (1 << i))
                    expected ^= columns[half * 4 + i];
            }
            if (table[x] !== expected)
                return;
        }
    }
    let best;
    const broadcastable = columns.reduce((mask, column, i) => (column & (column - 1)) ? mask | (1 << i) : mask, 0);
    for (let broadcasts = broadcastable;; broadcasts = (broadcasts - 1) & broadcastable) {
        const diagonals = new Array(15).fill(0);
        let operations = 0;
        let terms = Number(bias !== 0);
        for (let i = 0; i < 8; i++) {
            if (broadcasts & (1 << i)) {
                terms++;
                operations += i === 0 ? 2 : 3;
                continue;
            }
            for (let j = 0; j < 8; j++) {
                if (columns[i] & (1 << j))
                    diagonals[j - i + 7] |= 1 << j;
            }
        }
        const masks = new Set();
        for (const [i, mask] of diagonals.entries()) {
            if (!mask)
                continue;
            terms++;
            operations += Number(i !== 7);
            if (mask !== 255)
                masks.add(sourceMask(i - 7, mask));
        }
        const cost = operations + masks.size + Math.max(0, terms - 1);
        if (!best || cost <= best.cost)
            best = { cost, broadcasts, diagonals };
        if (broadcasts === 0)
            break;
    }
    return { ...best, columns, bias };
}
function sourceMask(shift, resultMask) {
    return shift < 0 ? resultMask << -shift : resultMask >>> shift;
}
function packedByteExpression(m, func, get, plan) {
    const splat = (byte) => m.i64.const(BigInt.asIntN(64, repeatByte * BigInt(byte)));
    const maskedUses = new Map();
    for (const [i, mask] of plan.diagonals.entries()) {
        if (!mask || mask === 255)
            continue;
        const source = sourceMask(i - 7, mask);
        maskedUses.set(source, (maskedUses.get(source) ?? 0) + 1);
    }
    const raw = b;
    const setup = [];
    const maskedSlots = new Map();
    for (const [mask, uses] of maskedUses) {
        if (uses < 2)
            continue;
        const local = raw._BinaryenFunctionAddVar(func, b.i64);
        setup.push(m.local.set(local, m.i64.and(get(), splat(mask))));
        maskedSlots.set(mask, local);
    }
    const terms = [];
    for (const [i, column] of plan.columns.entries()) {
        if (!(plan.broadcasts & (1 << i)))
            continue;
        const bit = i ? m.i64.shr_u(get(), m.i64.const(i)) : get();
        terms.push(m.i64.mul(m.i64.and(bit, splat(1)), m.i64.const(column)));
    }
    for (const [i, mask] of plan.diagonals.entries()) {
        if (!mask)
            continue;
        const shift = i - 7;
        const source = sourceMask(shift, mask);
        const slot = maskedSlots.get(source);
        const input = slot !== undefined ? m.local.get(slot, b.i64) :
            source === 255 ? get() : m.i64.and(get(), splat(source));
        terms.push(shift < 0 ? m.i64.shr_u(input, m.i64.const(-shift)) :
            shift > 0 ? m.i64.shl(input, m.i64.const(shift)) : input);
    }
    if (plan.bias !== 0 || !terms.length)
        terms.push(splat(plan.bias));
    while (terms.length > 1) {
        const count = terms.length;
        for (let i = 0; i < count; i += 2)
            terms[i >>> 1] = i + 1 === count ? terms[i] : m.i64.xor(terms[i], terms[i + 1]);
        terms.length = Math.ceil(count / 2);
    }
    return setup.length ? m.block(null, [...setup, terms[0]], b.i64) : terms[0];
}
function simpleAddress(expr) {
    const n = b.getExpressionInfo(expr);
    if (n.type !== b.i32)
        return false;
    if (n.id === b.LocalGetId || n.id === b.ConstId)
        return true;
    if (n.id !== b.BinaryId)
        return false;
    const s = n;
    return ((s.op === b.AddInt32 || s.op === b.ShlInt32) &&
        simpleAddress(s.left) &&
        simpleAddress(s.right));
}
function inputValue(expr) {
    const n = b.getExpressionInfo(expr);
    if (n.type !== b.v128)
        return false;
    if (n.id === b.LocalGetId)
        return true;
    if (n.id === b.LoadId || n.id === b.SIMDLoadId)
        return simpleAddress(n.ptr);
    return false;
}
export function nibbleTableBlock(m, func, expr) {
    if (b.getExpressionType(expr) !== b.v128)
        return 0;
    return synthesize(m, func, expr, false, "block");
}
export function nibbleTableRegisterMap(m, func, expr) {
    return synthesize(m, func, expr, false, "register-table");
}
export function hasNibbleTableRegisterMap(m, expr) {
    return registerMaps(expr, false, "register-table") !== undefined;
}
export function packedNibbleRegisterMap(expr) {
    const map = registerMaps(expr, false, "register-table");
    const plan = map && packedBytePlan(map.output);
    if (!map || !plan || plan.cost >= map.operations)
        return;
    return {
        anchor: map.anchor,
        emit: (m, func, input) => packedByteExpression(m, func, input, plan),
    };
}
export function packedWordRegisterMap(m, func, expr) {
    return synthesize(m, func, expr, true, "word");
}
export function hasPackedWordRegisterMap(expr) {
    const map = registerMaps(expr, true, "word");
    const plan = map && packedBytePlan(map.output);
    return Boolean(map && plan && plan.cost < map.operations && map.saved.every(({ t }) => packedBytePlan(t)));
}
export function packedWordExpressionPlan(expr) {
    const map = registerMaps(expr, true, "word", true);
    const plan = map && packedBytePlan(map.output);
    if (!map || !plan || map.saved.length || b.getExpressionId(map.anchor) !== b.LocalGetId || plan.cost >= map.operations)
        return;
    return {
        input: b.getExpressionInfo(map.anchor).index,
        emit: (m, func, input) => packedByteExpression(m, func, input, plan),
    };
}
export function nibbleTableExpressionPlan(expr) {
    const map = registerMaps(expr, false, "register-table", true);
    if (!map || map.saved.length || map.operations < 6 || b.getExpressionId(map.anchor) !== b.LocalGetId)
        return;
    return {
        input: b.getExpressionInfo(map.anchor).index,
        emit: (m, _func, input) => nibbleLookup(m, input, map.output, map.nonlinear),
    };
}
function registerMaps(root, scalar, mode, pureGraph = false) {
    const block = mode === "block";
    const xor = scalar ? b.XorInt64 : b.XorVec128;
    const and = scalar ? b.AndInt64 : b.AndVec128;
    const or = scalar ? b.OrInt64 : b.OrVec128;
    let anchor = 0, shifts = 0;
    let nonlinear = false;
    const locals = new Map();
    let inputLocal = -1;
    let remaining = 256;
    let operations = 0;
    const memo = pureGraph ? new Map() : undefined;
    function evaluate(expr) {
        const existing = memo?.get(expr);
        if (existing)
            return existing;
        const value = evaluateNode(expr);
        if (value)
            memo?.set(expr, value);
        return value;
    }
    function evaluateNode(expr) {
        if (!expr || --remaining < 0 || b.getExpressionType(expr) === b.unreachable)
            return;
        const n = b.getExpressionInfo(expr);
        if (mode === "word" && !anchor && !locals.size && n.id === b.BinaryId) {
            const { op, left, right } = n;
            if (op === xor && [left, right].every(value => b.getExpressionId(value) === b.LocalGetId &&
                b.getExpressionType(value) === b.i64)) {
                anchor = expr;
                return identity;
            }
        }
        if (mode === "word" && !anchor && !locals.size && n.id === b.LocalGetId && n.type === b.i64) {
            anchor = expr;
            inputLocal = n.index;
            return identity;
        }
        if ((block || mode === "register-table") &&
            !anchor &&
            !locals.size &&
            (inputValue(expr) ||
                (n.id === b.BinaryId &&
                    n.op === xor &&
                    inputValue(n.left) &&
                    inputValue(n.right)))) {
            anchor = expr;
            if (n.id === b.LocalGetId)
                inputLocal = n.index;
            return identity;
        }
        if (n.id === b.LoadId ||
            (n.id === b.BinaryId &&
                n.op === xor &&
                load(n.left, scalar) &&
                load(n.right, scalar))) {
            if (anchor || (n.id === b.LoadId && !load(expr, scalar)))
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
                return (locals.get(n.index) ??
                    (n.index === inputLocal ? identity : undefined));
            case b.LocalSetId: {
                const s = n;
                const v = evaluate(s.value);
                if (v)
                    locals.set(s.index, v);
                return v;
            }
            case b.ConstId: {
                if (scalar && n.type === b.i64) {
                    const value = integerConstantValue(expr, 64);
                    return bits((i) => (value & (1n << BigInt(i & 63)) ? one : 0n));
                }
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
                if (scalar && (s.op === b.ShlInt64 || s.op === b.ShrUInt64)) {
                    const amount = integerConstantValue(s.right, 64);
                    if (amount === null)
                        return;
                    const v = evaluate(s.left);
                    if (!v)
                        return;
                    const count = Number(amount & 63n);
                    shifts++;
                    operations++;
                    return bits((i) => {
                        const j = i + (s.op === b.ShlInt64 ? -count : count);
                        return i >> 6 === j >> 6 ? v[j] : 0n;
                    });
                }
                if (![and, or, xor, b.AddVecI8x16].includes(s.op))
                    return;
                const x = evaluate(s.left);
                if (!x)
                    return;
                const y = evaluate(s.right);
                if (!y)
                    return;
                operations++;
                if (s.op === b.AddVecI8x16) {
                    if (!x.every((bit, i) => bit === y[i]))
                        return;
                    shifts++;
                    return bits((i) => ((i & 7) === 0 ? 0n : x[i - 1]));
                }
                const out = [];
                for (let i = 0; i < 128; i++) {
                    const a = x[i], c = y[i];
                    if (s.op === xor)
                        out.push(a ^ c);
                    else if (a === c)
                        out.push(a);
                    else if (a === 0n || c === 0n)
                        out.push(s.op === and ? 0n : a | c);
                    else if (a === one || c === one)
                        out.push(s.op === or ? one : a === one ? c : a);
                    else {
                        const exact = nibbleGate(a, c, s.op === or);
                        if (exact === undefined)
                            return;
                        nonlinear = true;
                        out.push(exact);
                    }
                }
                return out;
            }
            default:
                return;
        }
    }
    const v = evaluate(root);
    if (block && !nonlinear)
        return;
    if (!v || !anchor || (shifts < 6 && !(nonlinear && shifts >= 3)))
        return;
    const output = tables(v);
    if (!output)
        return;
    const saved = [];
    for (const [index, value] of locals) {
        const t = tables(value);
        if (!t)
            return;
        saved.push({ index, t });
    }
    return { anchor, output, saved, operations, nonlinear };
}
function synthesize(m, func, root, scalar, mode) {
    const map = registerMaps(root, scalar, mode);
    if (!map)
        return 0;
    const { anchor, output, saved, operations, nonlinear } = map;
    const raw = b;
    if (mode === "word") {
        const plan = packedBytePlan(output);
        if (!plan || plan.cost >= operations)
            return 0;
        const assignments = saved.map(({ index, t }) => ({ index, plan: packedBytePlan(t) }));
        if (assignments.some(({ plan }) => !plan))
            return 0;
        const input = raw._BinaryenFunctionAddVar(func, b.i64);
        const get = () => m.local.get(input, b.i64);
        return m.block(null, [
            m.local.set(input, m.copyExpression(anchor)),
            ...assignments.map(({ index, plan }) => m.local.set(index, packedByteExpression(m, func, get, plan))),
            packedByteExpression(m, func, get, plan),
        ], b.i64);
    }
    const input = raw._BinaryenFunctionAddVar(func, b.v128);
    const get = () => m.local.get(input, b.v128);
    const lookup = (table) => {
        const result = nibbleLookup(m, get, table, nonlinear);
        return scalar ? m.i64x2.extract_lane(result, 0) : result;
    };
    const value = m.block(null, [
        m.local.set(input, scalar
            ? m.i64x2.splat(m.copyExpression(anchor))
            : m.copyExpression(anchor)),
        ...saved.map(({ index, t }) => m.local.set(index, lookup(t))),
        lookup(output),
    ], scalar ? b.i64 : b.v128);
    return value;
}
function nibbleLookup(m, get, [low, high], nonlinear) {
    const mask = () => m.v128.const(Array(16).fill(15));
    const byteShift = nonlinear &&
        (process.env["AS_SIMD_NIBBLE_SHIFT"] === "byte" ||
            (simdTarget() === "arm64" &&
                process.env["AS_SIMD_NIBBLE_SHIFT"] !== "word"));
    const usedBits = (table) => table.reduce((a, x) => a | x, 0);
    const combine = usedBits(low) & usedBits(high) ? m.v128.xor : m.v128.or;
    return combine(m.i8x16.swizzle(m.v128.const(low), m.v128.and(get(), mask())), m.i8x16.swizzle(m.v128.const(high), byteShift
        ? m.i8x16.shr_u(get(), m.i32.const(4))
        : m.v128.and(m.i16x8.shr_u(get(), m.i32.const(4)), mask())));
}
