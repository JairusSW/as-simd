import b from "assemblyscript/binaryen";
import { inlineCtz } from "./word-ctz.js";
const raw = b;
const predicates = new Map();
for (const [type, width] of [
    ["I8x16", 8],
    ["I16x8", 16],
    ["I32x4", 32],
    ["I64x2", 64],
    ["F32x4", 32],
    ["F64x2", 64],
]) {
    for (const op of ["Eq", "Ne"])
        predicates.set(b[`${op}Vec${type}`], width);
    for (const op of ["Lt", "Gt", "Le", "Ge"]) {
        if (type === "F32x4" || type === "F64x2")
            predicates.set(b[`${op}Vec${type}`], width);
        else {
            predicates.set(b[`${op}SVec${type}`], width);
            if (type !== "I64x2")
                predicates.set(b[`${op}UVec${type}`], width);
        }
    }
}
function uniformBits(expr, depth = 0) {
    const v = b.getExpressionInfo(expr);
    if (v.id !== b.BinaryId || depth > 12)
        return 0;
    if ([b.AndVec128, b.OrVec128, b.XorVec128, b.AndNotVec128].includes(v.op))
        return Math.min(uniformBits(v.left, depth + 1), uniformBits(v.right, depth + 1));
    return predicates.get(v.op) ?? 0;
}
const widths = new Map([
    [b.BitmaskVecI8x16, 8],
    [b.BitmaskVecI16x8, 16],
    [b.BitmaskVecI32x4, 32],
    [b.BitmaskVecI64x2, 64],
]);
function packedLaneIndex(m, vector, width, leadingCountFunction = 0) {
    const zero = m.v128.const(Array(16).fill(0));
    let compact;
    if (width === 8) {
        const pairs = m.i16x8.shr_s(vector, m.i32.const(4));
        compact = m.i8x16.narrow_i16x8_s(pairs, zero);
    }
    else {
        compact = width === 16 ? m.i8x16.narrow_i16x8_s(vector, zero) :
            m.i16x8.narrow_i32x4_s(vector, zero);
    }
    const word = m.i64x2.extract_lane(compact, 0);
    const position = leadingCountFunction ? inlineCtz(m, leadingCountFunction, word, 64) : m.i64.ctz(word);
    return m.i32.shr_u(m.i32.wrap(position), m.i32.const(Math.log2(width) - 1));
}
const nonzeroComparisons = [
    [8, b.EqVecI8x16, b.NeVecI8x16],
    [16, b.EqVecI16x8, b.NeVecI16x8],
    [32, b.EqVecI32x4, b.NeVecI32x4],
    [64, b.EqVecI64x2, b.NeVecI64x2],
];
function rawNonzeroMask(expr, vector) {
    const invert = b.getExpressionInfo(expr);
    const inverted = invert.id === b.BinaryId && invert.op === b.XorInt32;
    if (inverted) {
        const isAllOnes = (value) => {
            const n = b.getExpressionInfo(value);
            return n.id === b.ConstId && n.value === -1;
        };
        if (isAllOnes(invert.right))
            expr = invert.left;
        else if (isAllOnes(invert.left))
            expr = invert.right;
        else
            return;
    }
    const mask = b.getExpressionInfo(expr);
    const width = mask.id === b.UnaryId && widths.get(mask.op);
    if (!width)
        return;
    const compare = b.getExpressionInfo(mask.value);
    if (compare.id !== b.BinaryId)
        return;
    const rawWidth = nonzeroComparisons.find(([, eq, ne]) => compare.op === (inverted ? eq : ne))?.[0];
    if (rawWidth === undefined || width > rawWidth)
        return;
    const isInput = (value) => {
        const n = b.getExpressionInfo(value);
        return n.id === b.LocalGetId && n.index === vector;
    };
    const isZero = (value) => {
        const n = b.getExpressionInfo(value);
        if (n.id === b.ConstId) {
            const lanes = n.value;
            return Array.isArray(lanes) && lanes.every(lane => lane === 0);
        }
        const splat = n;
        if (splat.id !== b.UnaryId ||
            ![b.SplatVecI8x16, b.SplatVecI16x8, b.SplatVecI32x4, b.SplatVecI64x2].includes(splat.op))
            return false;
        const scalar = b.getExpressionInfo(splat.value);
        return scalar.id === b.ConstId && (scalar.value === 0 || scalar.value === 0n);
    };
    if ((isInput(compare.left) && isZero(compare.right)) ||
        (isInput(compare.right) && isZero(compare.left)))
        return { width, rawWidth };
    return undefined;
}
function firstMask(expr, vector, inspectRaw, set) {
    if (!expr)
        return;
    const n = b.getExpressionInfo(expr);
    switch (n.id) {
        case b.BlockId:
            return firstMask(n.children[0], vector, inspectRaw, (x) => raw._BinaryenBlockSetChildAt(expr, 0, x));
        case b.IfId: {
            const branch = n;
            const check = b.getExpressionInfo(branch.condition);
            const safeOperand = (x) => [b.LocalGetId, b.ConstId].includes(b.getExpressionId(x));
            if (!inspectRaw || branch.ifFalse || check.id !== b.BinaryId || check.op !== b.LeUInt32 ||
                !safeOperand(check.left) || !safeOperand(check.right))
                return;
            return firstMask(branch.ifTrue, vector, inspectRaw, x => raw._BinaryenIfSetIfTrue(expr, x));
        }
        case b.BreakId:
            return firstMask(n.value, vector, inspectRaw, (x) => raw._BinaryenBreakSetValue(expr, x));
        case b.ReturnId:
            return firstMask(n.value, vector, inspectRaw, (x) => raw._BinaryenReturnSetValue(expr, x));
        case b.LocalSetId:
            return firstMask(n.value, vector, inspectRaw, (x) => raw._BinaryenLocalSetSetValue(expr, x));
        case b.BinaryId: {
            const p = n;
            const left = b.getExpressionId(p.left);
            if (left === b.ConstId || left === b.LocalGetId)
                return firstMask(p.right, vector, inspectRaw, (x) => raw._BinaryenBinarySetRight(expr, x));
            return firstMask(p.left, vector, inspectRaw, (x) => raw._BinaryenBinarySetLeft(expr, x));
        }
        case b.UnaryId: {
            const p = n;
            if (inspectRaw && p.op === b.CtzInt32) {
                const raw = rawNonzeroMask(p.value, vector);
                if (raw)
                    return { ...raw, set, ctz: set };
            }
            const width = widths.get(p.op);
            if (!width) {
                const inner = firstMask(p.value, vector, inspectRaw, (x) => raw._BinaryenUnarySetValue(expr, x));
                const child = b.getExpressionInfo(p.value);
                if (inner && p.op === b.CtzInt32 && child.id === b.UnaryId && widths.has(child.op))
                    inner.ctz = set;
                return inner;
            }
            const local = b.getExpressionInfo(p.value);
            return local.id === b.LocalGetId && local.index === vector
                ? { width, set }
                : undefined;
        }
    }
    return undefined;
}
export function shareBranchMask(m, expr, func, previous = 0, firstLane) {
    const branch = b.getExpressionInfo(expr);
    if (branch.id !== b.IfId)
        return false;
    const test = b.getExpressionInfo(branch.condition);
    if (test.id !== b.UnaryId || test.op !== b.AnyTrueVec128)
        return false;
    const read = b.getExpressionInfo(test.value);
    const adjacent = read.id === b.LocalGetId && previous;
    if (!adjacent && read.id !== b.LocalSetId)
        return false;
    const def = (adjacent ? b.getExpressionInfo(previous) : read);
    if (def.id !== b.LocalSetId ||
        (adjacent && def.index !== read.index))
        return false;
    const use = firstMask(branch.ifTrue, def.index, firstLane === "branch", (x) => raw._BinaryenIfSetIfTrue(expr, x));
    if (!use || (use.rawWidth === undefined && uniformBits(def.value) < use.width))
        return false;
    if (firstLane && use.ctz && (use.width <= 32 || use.rawWidth !== undefined)) {
        const vector = () => m.local.get(def.index, b.v128);
        if (firstLane === "packed") {
            use.ctz(packedLaneIndex(m, vector(), use.width));
            return true;
        }
        const slot = raw._BinaryenFunctionAddVar(func, b.i64);
        const low = () => m.local.get(slot, b.i64);
        const readLane = (lane) => m.i64x2.extract_lane(vector(), lane);
        const first = m.i64.ctz(low());
        const second = m.i64.add(m.i64.const(64), m.i64.ctz(readLane(1)));
        const position = m.if(m.i64.eqz(m.local.tee(slot, readLane(0), b.i64)), second, first);
        const laneWidth = use.rawWidth ?? use.width;
        const lane = m.i32.shr_u(m.i32.wrap(position), m.i32.const(Math.log2(laneWidth)));
        use.ctz(laneWidth === use.width ? lane : m.i32.shl(lane, m.i32.const(Math.log2(laneWidth / use.width))));
        return true;
    }
    if (firstLane)
        return false;
    const slot = raw._BinaryenFunctionAddVar(func, b.i32);
    const mask = use.width === 8
        ? m.i8x16
        : use.width === 16
            ? m.i16x8
            : use.width === 32
                ? m.i32x4
                : m.i64x2;
    raw._BinaryenIfSetCondition(expr, m.local.tee(slot, mask.bitmask(test.value), b.i32));
    use.set(m.local.get(slot, b.i32));
    return true;
}
export function shareComputedMask(m, expr, func) {
    const branch = b.getExpressionInfo(expr);
    const select = branch.id === b.SelectId;
    if (!branch.condition)
        return false;
    if (select) {
        const alt = b.getExpressionId(branch.ifFalse);
        if (alt !== b.LocalGetId && alt !== b.ConstId)
            return false;
    }
    const value = select
        ? branch.ifTrue
        : branch.value;
    if (!value)
        return false;
    const count = b.getExpressionInfo(value);
    if (count.id !== b.UnaryId ||
        ![b.CtzInt32, b.ClzInt32, b.PopcntInt32].includes(count.op))
        return false;
    const test = b.getExpressionInfo(branch.condition);
    if (test.id !== b.UnaryId || test.op !== b.AnyTrueVec128)
        return false;
    const read = b.getExpressionInfo(test.value);
    const bits = b.getExpressionInfo(count.value);
    if (read.id !== b.LocalGetId || bits.id !== b.UnaryId)
        return false;
    const width = widths.get(bits.op);
    if (!width)
        return false;
    const def = b.getExpressionInfo(bits.value);
    if (def.id !== b.LocalSetId ||
        !def.isTee ||
        def.index !== read.index ||
        uniformBits(def.value) < width)
        return false;
    const slot = raw._BinaryenFunctionAddVar(func, b.i32);
    raw._BinaryenUnarySetValue(value, m.local.tee(slot, count.value, b.i32));
    const set = select
        ? raw._BinaryenSelectSetCondition
        : raw._BinaryenBreakSetCondition;
    set(expr, m.local.get(slot, b.i32));
    return true;
}
function laneChoice(expr) {
    const info = b.getExpressionInfo(expr);
    let value, fallback, condition;
    const block = info.id === b.BlockId ? info : undefined;
    if (block) {
        if (block.type !== b.i32 || block.children.length !== 2)
            return;
        const drop = b.getExpressionInfo(block.children[0]);
        if (drop.id !== b.DropId)
            return;
        const branch = b.getExpressionInfo(drop.value);
        if (branch.id !== b.BreakId ||
            branch.name !== block.name ||
            !branch.value ||
            !branch.condition)
            return;
        value = branch.value;
        condition = branch.condition;
        fallback = block.children[1];
    }
    else if (info.id === b.SelectId) {
        const select = info;
        value = select.ifTrue;
        condition = select.condition;
        fallback = select.ifFalse;
    }
    else if (info.id === b.IfId) {
        const branch = info;
        if (branch.type !== b.i32 || !branch.ifFalse)
            return;
        value = branch.ifTrue;
        fallback = branch.ifFalse;
        condition = branch.condition;
    }
    else
        return;
    return { block, value, fallback, condition };
}
export function packedLaneSentinel(m, expr, leadingCountFunction = 0) {
    const choice = laneChoice(expr);
    if (!choice)
        return expr;
    const { block, value, fallback, condition } = choice;
    const count = b.getExpressionInfo(value);
    const test = b.getExpressionInfo(condition);
    const miss = b.getExpressionInfo(fallback);
    if (count.id !== b.UnaryId || count.op !== b.CtzInt32 ||
        test.id !== b.UnaryId || test.op !== b.AnyTrueVec128 || miss.id !== b.ConstId)
        return expr;
    const bits = b.getExpressionInfo(count.value);
    const width = bits.id === b.UnaryId && widths.get(bits.op);
    if (!width || width > 32 || miss.value !== 128 / width)
        return expr;
    const conditionFirst = b.getExpressionId(expr) === b.IfId;
    const definition = conditionFirst ? test.value : bits.value;
    const read = b.getExpressionInfo(conditionFirst ? bits.value : test.value);
    const tee = b.getExpressionInfo(definition);
    if (tee.id !== b.LocalSetId || !tee.isTee || read.id !== b.LocalGetId || read.index !== tee.index ||
        uniformBits(tee.value) < width)
        return expr;
    const result = packedLaneIndex(m, definition, width, leadingCountFunction);
    return block ? m.block(block.name, [result], b.i32) : result;
}
export function firstLaneSentinel(m, expr) {
    const choice = laneChoice(expr);
    if (!choice)
        return expr;
    const { block, value, fallback, condition } = choice;
    const count = b.getExpressionInfo(value);
    const deflt = b.getExpressionInfo(fallback);
    const read = b.getExpressionInfo(condition);
    if (count.id !== b.UnaryId ||
        count.op !== b.CtzInt32 ||
        read.id !== b.LocalGetId ||
        deflt.id !== b.ConstId ||
        typeof deflt.value !== "number")
        return expr;
    const def = b.getExpressionInfo(count.value);
    if (def.id !== b.LocalSetId || !def.isTee || def.index !== read.index)
        return expr;
    const bits = b.getExpressionInfo(def.value);
    const width = bits.id === b.UnaryId && widths.get(bits.op);
    const k = deflt.value;
    if (!width || k < 128 / width || k > 32)
        return expr;
    const result = k === 32 ? value : m.i32.ctz(m.i32.or(count.value, m.i32.const(1 << k)));
    return block ? m.block(block.name, [result], b.i32) : result;
}
