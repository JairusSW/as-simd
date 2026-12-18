import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { integerSplat } from "./integer-splat.js";
const equal = { 1: b.EqVecI8x16, 2: b.EqVecI16x8, 4: b.EqVecI32x4 };
const unequal = { 1: b.NeVecI8x16, 2: b.NeVecI16x8, 4: b.NeVecI32x4 };
const allTrue = { 1: b.AllTrueVecI8x16, 2: b.AllTrueVecI16x8, 4: b.AllTrueVecI32x4 };
function as(expr, id) {
    return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) : undefined;
}
const getConstant = (expr) => as(expr, b.ConstId)?.value;
const branches = (expr) => as(expr, b.BlockId)?.children;
function constantDrop(expr) {
    const drop = as(expr, b.DropId);
    if (!drop)
        return b.getExpressionId(expr) === b.NopId;
    const unary = as(drop.value, b.UnaryId);
    return as(drop.value, b.ConstId) !== undefined ||
        unary?.op === b.EqZInt32 && as(unary.value, b.ConstId) !== undefined;
}
function stage(expr) {
    let node = expr;
    for (let depth = 0; depth < 4; ++depth) {
        const nested = branches(node)?.filter(child => !constantDrop(child));
        if (nested?.length !== 1)
            break;
        node = nested[0];
    }
    const loop = as(node, b.LoopId);
    const test = as(loop?.body ?? node, b.IfId);
    if (!test || test.ifFalse)
        return;
    const probe = as(test.condition, b.IfId);
    if (!probe || !probe.ifFalse || !constant(probe.ifFalse, 0))
        return;
    const actions = branches(test.ifTrue) ?? [test.ifTrue];
    if (actions.length !== (loop ? 2 : 1))
        return;
    if (loop) {
        const back = as(actions[1], b.BreakId);
        if (back?.name !== loop.name || back?.condition || back?.value)
            return;
    }
    const next = as(actions[0], b.LocalSetId);
    const advance = next && !next.isTee && binary(next.value, b.AddInt32);
    const width = advance && getConstant(advance.right);
    const cursor = next?.index;
    if (!advance || cursor === undefined || local(advance.left) !== cursor ||
        (width !== 1 && width !== 2 && width !== 4 && width !== 8 && width !== 16))
        return;
    return { loop, test, probe, cursor, width };
}
function hasBound(expr, ptr, end, width) {
    const sum = binary(expr, b.LeUInt32);
    const add = sum && local(sum.right) === end && binary(sum.left, b.AddInt32);
    if (add && local(add.left) === ptr && constant(add.right, width))
        return "add";
    const limit = binary(expr, b.GeUInt32);
    const diff = limit && constant(limit.right, width) && binary(limit.left, b.SubInt32);
    if (diff && local(diff.left) === end && local(diff.right) === ptr)
        return "distance";
    return undefined;
}
function readAt(expr, ptr, bytes, type) {
    const load = as(expr, b.LoadId);
    return !!load && load.type === type && load.bytes === bytes && !load.isAtomic && !load.isSigned &&
        !load.offset && local(load.ptr) === ptr;
}
function remaining(expr, ptr, amount) {
    if (!amount)
        return local(expr) === ptr;
    const add = binary(expr, b.AddInt32);
    return !!add && local(add.left) === ptr && constant(add.right, amount);
}
function scalarTail(expr, result) {
    const last = stage(expr);
    const ret = as(result, b.ReturnId);
    if (!last?.loop || local(ret?.value ?? 0) !== last.cursor ||
        (last.width !== 1 && last.width !== 2 && last.width !== 4))
        return;
    const limit = binary(last.probe.condition, b.LtUInt32);
    const end = limit && local(limit.right);
    if (!limit || local(limit.left) !== last.cursor || end === undefined || end === last.cursor)
        return;
    const equals = binary(last.probe.ifTrue, b.EqInt32);
    if (!equals)
        return;
    for (const [read, literal] of [[equals.left, equals.right], [equals.right, equals.left]]) {
        const fill = getConstant(literal);
        if (typeof fill !== "number" || !readAt(read, last.cursor, last.width, b.i32))
            continue;
        if (last.width !== 4 && (fill < 0 || fill >= 2 ** (8 * last.width)))
            continue;
        return { cursor: last.cursor, end, lane: last.width, fill: fill >>> 0 };
    }
    return undefined;
}
function repeated(fill, bytes, lane) {
    let word = 0n;
    for (let i = 0; i < bytes; i += lane)
        word |= BigInt(fill) << BigInt(8 * i);
    return word;
}
function halfwordPair(expr, tail) {
    const { cursor: ptr, end, lane, fill } = tail;
    if (lane !== 2)
        return false;
    const test = as(expr, b.IfId);
    const body = test && !test.ifFalse && branches(test.ifTrue);
    if (!body || body.length !== 4 || !hasBound(test.condition, ptr, end, 4))
        return false;
    const saved = as(body[0], b.LocalSetId);
    const next = as(body[3], b.LocalSetId);
    if (!saved || saved.isTee || saved.index === ptr || saved.index === end ||
        !readAt(saved.value, ptr, 4, b.i32) ||
        next?.index !== ptr || next.isTee || !remaining(next.value, ptr, 4))
        return false;
    for (let lane = 0; lane < 2; ++lane) {
        const mismatch = as(body[lane + 1], b.IfId);
        const cmp = mismatch && !mismatch.ifFalse && binary(mismatch.condition, b.NeInt32);
        const ret = mismatch && as(mismatch.ifTrue, b.ReturnId);
        if (!cmp || !ret || !remaining(ret.value, ptr, lane * 2))
            return false;
        const mask = lane === 0 && binary(cmp.left, b.AndInt32);
        if (lane === 0 && (!mask || !constant(mask.right, 65535)))
            return false;
        if (local(mask ? mask.left : cmp.left) !== saved.index ||
            !constant(cmp.right, lane === 0 ? fill : Number(BigInt.asIntN(32, repeated(fill, 4, 2)))))
            return false;
    }
    return true;
}
function wideProbe(module, expr, tail) {
    const scan = stage(expr);
    if (!scan || scan.cursor !== tail.cursor || scan.width <= tail.lane ||
        scan.width % tail.lane)
        return;
    const bound = hasBound(scan.probe.condition, scan.cursor, tail.end, scan.width);
    if (!bound)
        return;
    const cmp = scan.probe.ifTrue;
    if (scan.width === 16) {
        const pass = as(cmp, b.UnaryId);
        const any = pass?.op === b.EqZInt32 && as(pass.value, b.UnaryId);
        const test = any && any.op === b.AnyTrueVec128 ? any.value : pass?.op === allTrue[tail.lane] ? pass.value : 0;
        const check = as(test, b.BinaryId);
        if (!check || (any ? check.op !== b.XorVec128 && check.op !== unequal[tail.lane] : check.op !== equal[tail.lane]))
            return;
        for (const [read, fill] of [[check.left, check.right], [check.right, check.left]]) {
            if (readAt(read, scan.cursor, 16, b.v128) && integerSplat(module, fill, (8 * tail.lane)) === tail.fill) {
                const diff = check.op === b.XorVec128 ? test : module.v128.xor(check.left, check.right);
                return { ...scan, bound, type: b.v128, diff };
            }
        }
    }
    else {
        const type = scan.width === 8 ? b.i64 : b.i32;
        const eq = binary(cmp, type === b.i64 ? b.EqInt64 : b.EqInt32);
        if (!eq)
            return;
        for (const [read, literal] of [[eq.left, eq.right], [eq.right, eq.left]]) {
            const value = getConstant(literal);
            if ((typeof value === "number" || typeof value === "bigint") &&
                readAt(read, scan.cursor, scan.width, type) &&
                BigInt.asUintN(8 * scan.width, BigInt(value)) === repeated(tail.fill, scan.width, tail.lane)) {
                const diff = type === b.i64 ? module.i64.xor(eq.left, eq.right) : module.i32.xor(eq.left, eq.right);
                return { ...scan, bound, type, diff };
            }
        }
    }
    return undefined;
}
const raw = b;
function reuseLoad(module, fn, scan, tail, mode) {
    const slot = raw._BinaryenFunctionAddVar(fn, scan.type);
    const { i32, i64, v128 } = module;
    const cursor = () => module.local.get(scan.cursor, b.i32);
    const end = () => module.local.get(tail.end, b.i32);
    const value = () => module.local.get(slot, scan.type);
    const saved = module.local.tee(slot, scan.diff, scan.type);
    const mismatch = scan.type === b.v128 ? v128.any_true(saved) :
        scan.type === b.i64 ? i64.ne(saved, i64.const(0)) : i32.ne(saved, i32.const(0));
    const offset32 = (bits) => i32.and(i32.shr_u(bits, i32.const(3)), i32.const(-tail.lane));
    const offset64 = (word) => offset32(i32.wrap(i64.ctz(word)));
    let offset;
    if (scan.type === b.v128 && mode === "word") {
        const half = raw._BinaryenFunctionAddVar(fn, b.i64);
        const lo = module.local.tee(half, module.i64x2.extract_lane(value(), 0), b.i64);
        offset = module.if(i64.eqz(lo), i32.add(i32.const(8), offset64(module.i64x2.extract_lane(value(), 1))), offset64(module.local.get(half, b.i64)));
    }
    else if (scan.type === b.v128) {
        const lanes = tail.lane === 1 ? module.i8x16 : tail.lane === 2 ? module.i16x8 : module.i32x4;
        const equals = lanes.eq(value(), v128.const(Array(16).fill(0)));
        offset = i32.ctz(i32.xor(module.i8x16.bitmask(equals), i32.const(-1)));
    }
    else {
        offset = scan.type === b.i64 ? offset64(value()) : offset32(i32.ctz(value()));
    }
    const inRange = scan.bound === "add"
        ? i32.le_u(cursor(), i32.const(-1 - scan.width))
        : i32.le_u(cursor(), end());
    const exit = module.if(inRange, module.return(i32.add(cursor(), offset)));
    const step = module.if(scan.probe.condition, module.if(mismatch, exit, scan.test.ifTrue));
    return scan.loop ? module.loop(scan.loop.name, step) : step;
}
export function scheduleRepeatedScanExits(module, mode) {
    const features = module.getFeatures();
    if (!(features & b.Features.SIMD128) ||
        features & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.SharedEverything | b.Features.CustomPageSizes) ||
        !module.hasMemory() || module.getMemoryInfo().shared)
        return 0;
    let changed = 0;
    for (let i = 0, n = module.getNumFunctions(); i < n; ++i) {
        const fn = module.getFunctionByIndex(i);
        const info = b.getFunctionInfo(fn);
        if (info.results !== b.i32)
            continue;
        const body = as(info.body, b.BlockId);
        if (!body || body.children.length < 3)
            continue;
        const items = body.children.slice();
        const tail = scalarTail(items.at(-2), items.at(-1));
        if (!tail)
            continue;
        let position = items.length - 3;
        let minimum = tail.lane;
        if (halfwordPair(items[position], tail)) {
            --position;
            minimum = 4;
        }
        let updated = false;
        for (; position >= 0; --position) {
            if (constantDrop(items[position]))
                continue;
            const scan = wideProbe(module, items[position], tail);
            if (!scan || scan.width < minimum)
                break;
            items[position] = reuseLoad(module, fn, scan, tail, mode);
            minimum = scan.width;
            updated = true;
        }
        if (updated) {
            raw._BinaryenFunctionSetBody(fn, module.block(body.name || null, items));
            ++changed;
        }
    }
    return changed;
}
