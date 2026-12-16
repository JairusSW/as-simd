import b from "assemblyscript/binaryen";
import { local } from "./byte-loop.js";
import { simdTarget } from "./target.js";
const raw = b;
const binaryOps = new Map([
    [b.AddSatSVecI16x8, "i16.add_sat_s"],
    [b.SubVecI16x8, "i16.sub"],
    [b.AvgrUVecI8x16, "u8.avgr"],
    [b.AndNotVec128, "andnot"],
]);
function load(expr) {
    const info = b.getExpressionInfo(expr);
    if (info.id !== b.LoadId ||
        info.type !== b.v128 ||
        info.bytes !== 16 ||
        info.isAtomic)
        return;
    const cursor = local(info.ptr);
    if (cursor !== undefined)
        return { cursor, offset: info.offset >>> 0 };
    return undefined;
}
function treeLoads(expr, op, depth = 0) {
    const input = load(expr);
    if (input)
        return [input];
    const info = b.getExpressionInfo(expr);
    if (depth >= 2 || info.id !== b.BinaryId || info.op !== op)
        return;
    const left = treeLoads(info.left, op, depth + 1);
    const right = left && treeLoads(info.right, op, depth + 1);
    if (left && right)
        return [...left, ...right];
    return undefined;
}
function match(expr, dst) {
    const info = b.getExpressionInfo(expr);
    if (info.id === b.UnaryId) {
        const { op, value } = info;
        const input = load(value);
        if (op === b.AbsVecI16x8 && input?.offset === 0)
            return { name: "i16.abs", inputs: [input] };
        return;
    }
    if (info.id !== b.BinaryId)
        return;
    const { op, left, right } = info;
    const name = binaryOps.get(op);
    if (name) {
        const a = load(left), c = load(right);
        if (a?.offset === 0 && c?.offset === 0)
            return { name, inputs: [a, c] };
        return;
    }
    if (op !== b.XorVec128 && op !== b.MaxUVecI8x16)
        return;
    const inputs = treeLoads(expr, op);
    if (inputs?.length !== 3)
        return;
    if (op === b.XorVec128 && inputs.every((input) => input.offset === 0)) {
        const destination = inputs.findIndex((input) => input.cursor === dst);
        if (destination < 0)
            return;
        return {
            name: "xor_update",
            inputs: inputs.filter((_, index) => index !== destination),
        };
    }
    if (op === b.MaxUVecI8x16 &&
        inputs.every((input) => input.cursor === inputs[0].cursor) &&
        new Set(inputs.map((input) => input.offset)).size === 3 &&
        inputs.every((input) => input.offset <= 2))
        return {
            name: "u8.max3",
            inputs: [{ cursor: inputs[0].cursor, offset: 2 }],
        };
    return undefined;
}
export function wagoSpan(m, func, body, count, saved) {
    if (!body.length ||
        !m.hasMemory() ||
        m.getMemoryInfo().shared ||
        m.getFeatures() &
            (b.Features.Memory64 |
                b.Features.MultiMemory |
                b.Features.CustomPageSizes))
        return 0;
    const store = b.getExpressionInfo(body[0]);
    if (store.id !== b.StoreId ||
        store.offset ||
        store.bytes !== 16 ||
        store.isAtomic ||
        b.getExpressionType(store.value) !== b.v128)
        return 0;
    const dst = local(store.ptr);
    if (dst === undefined)
        return 0;
    const plan = match(store.value, dst);
    if (!plan)
        return 0;
    const schedule = process.env["AS_SIMD_WAGO_SPAN_SCHEDULE"];
    const tuneNeon = schedule === undefined && simdTarget() === "arm64";
    if (tuneNeon && plan.name === "xor_update")
        return 0;
    const cursors = new Set();
    for (const expr of body.slice(1)) {
        const set = b.getExpressionInfo(expr);
        if (set.id !== b.LocalSetId ||
            set.isTee ||
            set.index === count ||
            set.index === saved ||
            cursors.has(set.index))
            return 0;
        const advance = b.getExpressionInfo(set.value);
        if (advance.id !== b.BinaryId ||
            advance.op !== b.AddInt32 ||
            local(advance.left) !== set.index)
            return 0;
        const step = b.getExpressionInfo(advance.right);
        if (step.id !== b.ConstId || step.value !== 16)
            return 0;
        cursors.add(set.index);
    }
    if (!cursors.has(dst) ||
        plan.inputs.some((input) => !cursors.has(input.cursor)))
        return 0;
    const len = raw._BinaryenFunctionAddVar(func, b.i32);
    const limit = raw._BinaryenFunctionAddVar(func, b.i64);
    const get = (index) => m.local.get(index, b.i32);
    const extend = (index) => m.i64.extend_u(get(index));
    const end = (index, offset) => m.i64.add(extend(index), m.i64.add(extend(len), m.i64.const(offset)));
    const within = (index, offset) => m.i64.le_u(end(index, offset), m.local.get(limit, b.i64));
    const pointers = [{ cursor: dst, offset: 0 }, ...plan.inputs];
    let safe = within(dst, 0);
    for (const { cursor, offset } of plan.inputs) {
        safe = m.i32.and(safe, within(cursor, offset));
        if (cursor !== dst) {
            safe = m.i32.and(safe, m.i32.or(m.i32.le_u(get(dst), get(cursor)), m.i64.le_u(end(cursor, offset), extend(dst))));
        }
    }
    const arity = pointers.length + 1;
    const variant = tuneNeon && plan.name === "u8.max3" ? "memory" : schedule;
    const name = variant === "memory" || variant === "memory256" ? variant + "." + plan.name : plan.name;
    const helper = "__as_simd_span_" + name;
    if (!m.getFunction(helper))
        m.addFunctionImport(helper, "as-simd-span", name, b.createType(Array(arity).fill(b.i32)), b.i32);
    const distance = (offset) => m.i32.add(get(len), m.i32.const(offset - 32));
    const invoke = m.call(helper, [
        ...pointers.map(({ cursor, offset }) => m.i32.add(get(cursor), distance(offset))),
        get(len),
    ], b.i32);
    const shift = () => m.i32.shr_u(get(len), m.i32.const(4));
    const advance = m.block(null, [
        ...[...cursors].map((cursor) => m.local.set(cursor, m.i32.add(get(cursor), get(len)))),
        m.local.set(count, m.i32.sub(get(count), shift())),
    ]);
    const countFits = m.i32.and(m.i32.ge_u(get(count), m.i32.const(256)), m.i32.lt_u(get(count), m.i32.const(0x10000000)));
    return m.if(countFits, m.block(null, [
        m.local.set(len, m.i32.shl(m.i32.and(get(count), m.i32.const(-8)), m.i32.const(4))),
        m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
        m.if(safe, m.if(invoke, advance)),
    ]));
}
