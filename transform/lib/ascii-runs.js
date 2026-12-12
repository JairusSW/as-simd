import b from "assemblyscript/binaryen";
import { integerSplat } from "./integer-splat.js";
import { simdTarget } from "./target.js";
function as(expr, id) {
    return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) : undefined;
}
const local = (e) => as(e, b.LocalGetId)?.index;
const literal = (e) => as(e, b.ConstId)?.value;
const set = (e) => {
    const info = as(e, b.LocalSetId);
    return info && !info.isTee ? info : undefined;
};
function asciiLoads(condition, position) {
    const eq = as(condition, b.BinaryId);
    const zero = as(condition, b.UnaryId);
    const mask = eq?.op === b.EqInt32 && literal(eq.right) === 0 ? eq.left :
        zero?.op === b.EqZInt32 ? zero.value : 0;
    const bits = as(mask, b.UnaryId);
    if (bits?.op !== b.BitmaskVecI8x16)
        return;
    const leaves = [];
    const flatten = (e, depth) => {
        const or = as(e, b.BinaryId);
        if (or?.op !== b.OrVec128) {
            leaves.push(e);
            return true;
        }
        return depth < 3 && flatten(or.left, depth + 1) && flatten(or.right, depth + 1);
    };
    if (!flatten(bits.value, 0) || leaves.length !== 4)
        return;
    const slots = [];
    let base;
    let start;
    for (const [i, e] of leaves.entries()) {
        const tee = as(e, b.LocalSetId);
        const load = tee?.isTee && as(tee.value, b.LoadId);
        if (!load || load.type !== b.v128 || load.isAtomic ||
            load.bytes !== 16 || load.offset !== 16 * i)
            return;
        slots.push(tee.index);
        if (i === 0) {
            const address = as(load.ptr, b.LocalSetId);
            const add = address?.isTee && as(address.value, b.BinaryId);
            if (!add || add.op !== b.AddInt32)
                return;
            start = local(add.left) === position ? local(add.right) :
                local(add.right) === position ? local(add.left) : undefined;
            if (start === undefined || start === position)
                return;
            base = address.index;
        }
        else if (local(load.ptr) !== base)
            return;
    }
    return base === undefined || start === undefined ? undefined : { base, start, slots };
}
const raw = b;
const recoveryModes = new Set(["recover2", "recover4", "recheck4"]);
export function tunedAsciiRuns() {
    const engine = process.env["AS_SIMD_ENGINE"];
    const explicit = process.env["AS_SIMD_ASCII_RUNS"];
    return (explicit === undefined || recoveryModes.has(explicit)) &&
        simdTarget() === "arm64" && (engine === "v8" || engine === "jsc");
}
export function tunedX64Validator() {
    const engine = process.env["AS_SIMD_ENGINE"];
    return simdTarget() === "x64" && (engine === "v8" || engine === "jsc");
}
export function asciiRunMode() {
    const explicit = process.env["AS_SIMD_ASCII_RUNS"];
    if (explicit !== undefined)
        return explicit;
    if (tunedAsciiRuns() || tunedX64Validator())
        return "1";
    const target = simdTarget();
    if (process.env["AS_SIMD_ENGINE"] === "wago")
        return target === "arm64" ? "boolean4" : target === "x64" ? "offset4" : "";
    return "";
}
export function asciiGroupingEnabled() {
    const mode = asciiRunMode();
    return recoveryModes.has(mode) || ["1", "2", "4", "offset2", "offset4", "adjacent2", "adjacent4",
        "offset8", "offset16", "boolean4", "boolean8"].includes(mode);
}
function asciiSchedule() {
    const explicit = asciiRunMode();
    if (explicit !== "1")
        return explicit;
    const engine = process.env["AS_SIMD_ENGINE"];
    if (engine === "wago" && simdTarget() === "x64")
        return "offset4";
    if (simdTarget() === "arm64" || engine === "jsc")
        return "4";
    return "2";
}
export function groupAsciiRuns(m, func, expr) {
    const loop = as(expr, b.LoopId);
    if (!loop || loop.type !== b.none || !m.hasMemory() || m.getMemoryInfo().shared ||
        m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory))
        return expr;
    const guard = as(loop.body, b.IfId);
    const bound = guard && !guard.ifFalse && as(guard.condition, b.BinaryId);
    if (!bound || bound.op !== b.LeSInt32)
        return expr;
    const span = as(bound.left, b.BinaryId);
    const end = local(bound.right);
    if (end === undefined || span?.op !== b.AddInt32 || literal(span.right) !== 64)
        return expr;
    const position = local(span.left);
    if (position === undefined)
        return expr;
    const work = as(guard.ifTrue, b.BlockId);
    if (work?.children.length !== 4)
        return expr;
    const [carryExpr, previousExpr, next, branch] = work.children;
    const carry = set(carryExpr);
    const previous = set(previousExpr);
    const advance = set(next);
    const again = as(branch, b.BreakId);
    const step = advance && as(advance.value, b.BinaryId);
    if (!carry || !previous || advance?.index !== position ||
        step?.op !== b.AddInt32 || local(step.left) !== position || literal(step.right) !== 64 ||
        again?.name !== loop.name || again.condition || again.value)
        return expr;
    const dispatch = as(carry.value, b.IfId);
    if (!dispatch?.ifFalse || dispatch.type !== b.v128)
        return expr;
    const clean = as(dispatch.ifTrue, b.BlockId);
    if (clean?.children.length !== 2 || integerSplat(m, clean.children[1], 8) !== 0)
        return expr;
    const accumulate = set(clean.children[0]);
    const merge = accumulate && as(accumulate.value, b.BinaryId);
    if (!merge || merge.op !== b.OrVec128 ||
        local(merge.left) !== accumulate.index || local(merge.right) !== carry.index)
        return expr;
    const loads = asciiLoads(dispatch.condition, position);
    if (!loads || local(previous.value) !== loads.slots[3])
        return expr;
    const state = [loads.base, loads.start, ...loads.slots, carry.index,
        previous.index, accumulate.index, position, end];
    if (new Set(state).size !== state.length)
        return expr;
    const schedule = asciiSchedule();
    const group = schedule.endsWith("16") ? 16 : schedule.endsWith("8") ? 8 : schedule.endsWith("4") ? 4 : 2;
    const bytes = 64 * group;
    const retry = process.env["AS_SIMD_ASCII_RETRY"] ??
        (asciiRunMode() === "1" ? "adaptive" : "512");
    const adaptive = retry === "adaptive";
    const cool = Number(retry ?? 512);
    const cooldown = [0, 256, 512, 1024, 4096].includes(cool) ? cool : 512;
    const addVar = (type) => raw._BinaryenFunctionAddVar(func, type);
    const postpone = cooldown ? addVar(b.i32) : undefined;
    const adjacent = schedule.startsWith("adjacent");
    const boolean = schedule.startsWith("boolean");
    const recover = recoveryModes.has(schedule);
    const remember = schedule.startsWith("recover");
    const nextClean = adjacent ? addVar(b.i32) : undefined;
    const offset = adjacent || recover || boolean || schedule.startsWith("offset") ? addVar(b.i32) : undefined;
    const delay = adaptive ? addVar(b.i32) : undefined;
    const entry = adaptive && offset === undefined ? addVar(b.i32) : undefined;
    const c = (n) => m.i32.const(n);
    const get = (i) => m.local.get(i, b.i32);
    const pos = () => get(position), limit = () => get(end), base = () => get(loads.base);
    const at = () => offset === undefined ? base() : m.i32.add(base(), get(offset));
    const advanced = () => offset === undefined ? pos() : m.i32.add(pos(), get(offset));
    const remaining = () => m.i32.sub(limit(), pos());
    const memBytes = m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16));
    const enough = () => m.i32.ge_u(remaining(), c(bytes + 64));
    const valid = m.i32.and(m.i32.and(m.i32.ge_s(limit(), c(0)), m.i32.le_u(pos(), limit())), m.i64.le_u(m.i64.add(m.i64.extend_u(base()), m.i64.extend_u(remaining())), memBytes));
    const saved = loads.slots.map(() => addVar(b.v128));
    const vectors = Array.from({ length: 4 * group }, (_, i) => {
        const value = m.v128.load(64 + i * 16, 1, at());
        const retain = saved[i - (4 * group - 4)];
        return retain === undefined ? value : m.local.tee(retain, value, b.v128);
    });
    const mergeSigns = (values) => {
        while (values.length > 1) {
            const nextLevel = [];
            for (let i = 0; i < values.length; i += 2)
                nextLevel.push(m.v128.or(values[i], values[i + 1]));
            values = nextLevel;
        }
        return values[0];
    };
    const prefixSign = remember ? addVar(b.v128) : undefined;
    const combined = prefixSign === undefined ? mergeSigns(vectors) : m.v128.or(m.local.tee(prefixSign, mergeSigns(vectors.slice(0, 2 * group)), b.v128), mergeSigns(vectors.slice(2 * group)));
    const isAscii = (value) => m.i32.eqz(boolean
        ? m.v128.any_true(m.v128.and(value, m.i8x16.splat(c(-128))))
        : m.i8x16.bitmask(value));
    const label = loop.name + "-ascii-run";
    const fits = offset === undefined ? enough() :
        m.i32.le_u(get(offset), m.i32.sub(remaining(), c(bytes + 64)));
    const steps = offset === undefined ? [
        m.local.set(loads.base, m.i32.add(base(), c(bytes))),
        m.local.set(position, m.i32.add(pos(), c(bytes))),
    ] : [m.local.set(offset, m.i32.add(get(offset), c(bytes)))];
    const failed = [];
    if (recover && offset !== undefined) {
        const half = bytes / 2;
        const prefix = prefixSign === undefined ?
            mergeSigns(Array.from({ length: 2 * group }, (_, i) => m.v128.load(64 + i * 16, 1, at()))) :
            m.local.get(prefixSign, b.v128);
        failed.push(m.if(isAscii(prefix), m.block(null, [
            ...loads.slots.map((i, j) => m.local.set(i, m.v128.load(half + j * 16, 1, at()))),
            m.local.set(offset, m.i32.add(get(offset), c(half))),
        ])));
    }
    if (delay !== undefined) {
        const progressed = offset === undefined ? m.i32.ne(pos(), get(entry)) : get(offset);
        const next = m.i32.shl(get(delay), c(1));
        failed.push(m.local.set(delay, m.if(progressed, c(cooldown), m.select(m.i32.lt_u(get(delay), c(8192)), next, c(8192)))));
    }
    if (postpone !== undefined)
        failed.push(m.local.set(postpone, m.i32.add(advanced(), delay === undefined ? c(cooldown) : get(delay))));
    const scan = m.loop(label, m.if(fits, m.if(isAscii(combined), m.block(null, [
        ...loads.slots.map((i, j) => m.local.set(i, m.local.get(saved[j], b.v128))),
        ...steps,
        m.br(label),
    ]), failed.length ? m.block(null, failed) : undefined)));
    const direct = entry === undefined ? scan : m.block(null, [m.local.set(entry, pos()), scan]);
    const more = offset === undefined ? direct : m.if(enough(), m.block(null, [
        m.local.set(offset, c(0)),
        scan,
        m.local.set(loads.base, at()),
        m.local.set(position, advanced()),
    ]));
    let bulk = m.if(valid, more);
    if (postpone !== undefined)
        bulk = m.if(m.i32.ge_u(pos(), get(postpone)), bulk);
    if (nextClean !== undefined) {
        bulk = m.block(null, [
            m.if(m.i32.eq(pos(), get(nextClean)), bulk),
            m.local.set(nextClean, m.i32.add(pos(), c(64))),
        ]);
    }
    raw._BinaryenIfSetIfTrue(carry.value, m.block(null, [clean.children[0], bulk, clean.children[1]], b.v128));
    const setup = [];
    if (postpone !== undefined)
        setup.push(m.local.set(postpone, c(0)));
    if (delay !== undefined)
        setup.push(m.local.set(delay, c(cooldown / 2)));
    if (nextClean !== undefined)
        setup.push(m.local.set(nextClean, c(-1)));
    return m.block(null, [...setup, expr]);
}
