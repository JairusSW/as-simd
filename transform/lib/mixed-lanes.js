import { simdTarget, tunedI64ProductSchedule } from "./target.js";
import b from "assemblyscript/binaryen";
import { vectorLoopExpressions } from "./loop-constants.js";
import { ExpressionRewriter } from "./visitor.js";
import { matchWordByteRotate } from "./byte-rotate.js";
import { immutableConstantInput } from "./integer-splat.js";
const gp = new Map([
    [b.XorVec128, b.XorInt64],
    [b.AndVec128, b.AndInt64],
    [b.OrVec128, b.OrInt64],
    [b.AddVecI64x2, b.AddInt64],
    [b.SubVecI64x2, b.SubInt64],
    [b.MulVecI64x2, b.MulInt64],
]);
export const i64LaneShiftOps = new Map([
    [b.ShlVecI64x2, b.ShlInt64],
    [b.ShrUVecI64x2, b.ShrUInt64],
    [b.ShrSVecI64x2, b.ShrSInt64],
]);
const raw = b;
export function shiftI64Lane(m, op, word, count) {
    return raw._BinaryenBinary(m.ptr, i64LaneShiftOps.get(op), word, m.i64.const(count & 63));
}
export function shiftRuntimeI64Lane(m, op, word, count) {
    return raw._BinaryenBinary(m.ptr, i64LaneShiftOps.get(op), word, m.i64.extend_u(m.copyExpression(count)));
}
export function selectWord(m, yes, no, mask, saved) {
    const difference = m.i64.xor(yes, m.local.tee(saved, no, b.i64));
    return m.i64.xor(m.i64.and(difference, mask), m.local.get(saved, b.i64));
}
function address(expr, mode = "none", budget = { extra: 1 }) {
    const p = b.getExpressionInfo(expr);
    if (p.id === b.LocalGetId || p.id === b.ConstId)
        return true;
    if (p.id !== b.BinaryId)
        return false;
    if (p.op !== b.AddInt32) {
        const accepted = p.op === b.SubInt32 ? mode !== "none" : mode === "all" && [
            b.MulInt32, b.ShlInt32, b.ShrUInt32, b.ShrSInt32,
            b.AndInt32, b.OrInt32, b.XorInt32,
        ].includes(p.op);
        if (budget.extra < 1 || !accepted)
            return false;
        budget.extra--;
    }
    return address(p.left, mode, budget) && address(p.right, mode, budget);
}
function seedLoads(expr, depth = 4) {
    const node = b.getExpressionInfo(expr);
    if (node.id === b.LoadId)
        return 1;
    if (node.id === b.ConstId && node.type === b.v128)
        return 0;
    if (node.id === b.UnaryId) {
        const splat = node;
        return splat.op === b.SplatVecI64x2 && b.getExpressionId(splat.value) === b.ConstId ? 0 : -1;
    }
    if (node.id !== b.BinaryId || !depth)
        return -1;
    const pair = node;
    if (![b.AndVec128, b.OrVec128, b.XorVec128, b.AddVecI64x2, b.SubVecI64x2].includes(pair.op))
        return -1;
    const left = seedLoads(pair.left, depth - 1), right = seedLoads(pair.right, depth - 1);
    return left < 0 || right < 0 ? -1 : left + right;
}
export function splitSharedSeed(module, func, value) {
    class Seed extends ExpressionRewriter {
        setup = 0;
        split(expr) {
            return this.visit(expr);
        }
        visit(expr) {
            if (this.setup)
                return expr;
            if (expr && seedLoads(expr) === 2) {
                const slot = raw._BinaryenFunctionAddVar(func, b.v128);
                this.setup = module.local.set(slot, expr);
                return module.local.get(slot, b.v128);
            }
            return super.visit(expr);
        }
        rewrite(expr) {
            return expr;
        }
    }
    const seed = new Seed(module);
    const result = seed.split(value);
    return seed.setup ? { setup: seed.setup, result } : undefined;
}
function rotateShifts(value) {
    const first = b.getExpressionInfo(value.left);
    const second = b.getExpressionInfo(value.right);
    if (first.id !== b.SIMDShiftId || second.id !== b.SIMDShiftId ||
        !((first.op === b.ShlVecI64x2 && second.op === b.ShrUVecI64x2) ||
            (first.op === b.ShrUVecI64x2 && second.op === b.ShlVecI64x2)))
        return;
    const producer = b.getExpressionInfo(first.vec);
    const read = b.getExpressionInfo(second.vec);
    if (read.id !== b.LocalGetId)
        return;
    if (producer.id === b.LocalGetId) {
        if (producer.index !== read.index)
            return;
    }
    else if (producer.id === b.LocalSetId) {
        const write = producer;
        if (!write.isTee || write.index !== read.index)
            return;
    }
    else
        return;
    return [first, second];
}
export function matchI64LaneRotate(value, temporary = () => false) {
    if (value.op !== b.OrVec128 && value.op !== b.XorVec128)
        return;
    const shifts = rotateShifts(value);
    if (!shifts)
        return;
    const [first, second] = shifts;
    const amount = b.getExpressionInfo(first.shift);
    const opposite = b.getExpressionInfo(second.shift);
    let firstCount;
    let secondCount;
    if (amount.id === b.ConstId && opposite.id === b.ConstId) {
        firstCount = amount.value;
        secondCount = opposite.value;
    }
    else {
        const write = amount;
        const diff = opposite;
        if (write.id !== b.LocalSetId || !write.isTee ||
            diff.id !== b.BinaryId || diff.op !== b.SubInt32)
            return;
        const initial = b.getExpressionInfo(write.value);
        const width = b.getExpressionInfo(diff.left);
        const read = b.getExpressionInfo(diff.right);
        if (initial.id !== b.ConstId || width.id !== b.ConstId ||
            read.id !== b.LocalGetId || read.index !== write.index ||
            !temporary(write.index))
            return;
        firstCount = initial.value;
        secondCount = width.value - firstCount;
    }
    firstCount &= 63;
    secondCount &= 63;
    if (firstCount + secondCount !== 64)
        return;
    return { input: first.vec, distance: first.op === b.ShlVecI64x2 ? firstCount : secondCount };
}
export function matchVariableRotate(value) {
    if (value.op !== b.OrVec128)
        return;
    const shifts = rotateShifts(value);
    if (!shifts)
        return;
    const [first, second] = shifts;
    const amount = b.getExpressionInfo(first.shift);
    const assignment = amount.id === b.LocalSetId ? amount : undefined;
    if (assignment && !assignment.isTee)
        return;
    const count = b.getExpressionInfo(assignment?.value ?? first.shift);
    const opposite = b.getExpressionInfo(second.shift);
    if (count.id !== b.LocalGetId || opposite.id !== b.BinaryId || opposite.op !== b.SubInt32)
        return;
    const base = b.getExpressionInfo(opposite.left);
    const read = b.getExpressionInfo(opposite.right);
    if (base.id !== b.ConstId || typeof base.value !== "number" || (base.value & 63) !== 0 ||
        read.id !== b.LocalGetId || (read.index !== count.index && read.index !== assignment?.index))
        return;
    return { input: first.vec, count: assignment?.value ?? first.shift, right: first.op === b.ShrUVecI64x2, assignment };
}
export class LocalReadCounts extends ExpressionRewriter {
    counts = new Map();
    complete = true;
    scan(func) {
        this.visit(b.getFunctionInfo(func).body);
    }
    visit(expr) {
        if (!expr || !this.complete || b.getExpressionId(expr) === b.NopId)
            return expr;
        try {
            this.complete = vectorLoopExpressions.has(b.getExpressionInfo(expr).id);
        }
        catch {
            this.complete = false;
        }
        return this.complete ? super.visit(expr) : expr;
    }
    rewrite(expr) {
        if (b.getExpressionId(expr) === b.LocalGetId) {
            const { index } = b.getExpressionInfo(expr);
            this.counts.set(index, (this.counts.get(index) ?? 0) + 1);
        }
        return expr;
    }
}
export function mixedRuntimeShiftMode() {
    const setting = process.env["AS_SIMD_MIXED_RUNTIME_SHIFTS"];
    if (setting !== undefined)
        return setting === "mixed" || setting === "gp" ? setting : undefined;
    const target = simdTarget(), engine = process.env["AS_SIMD_ENGINE"];
    const tuned = (target === "arm64" || target === "x64") &&
        (engine === "v8" || engine === "jsc" || engine === "wago");
    const portable = engine === undefined &&
        (target === undefined || target === "portable" || target === "arm64" || target === "x64");
    if (!tuned && !portable)
        return;
    const preferGp = tuned && (target === "arm64" || engine === "jsc") ||
        process.env["AS_SIMD_MIXED_WORD_MODE"] === "gp";
    return preferGp ? "gp" : "mixed";
}
export function exposeProductInputs(module, allProducts = false, runtimeShiftChainsOnly = false) {
    class ProductFunctions extends ExpressionRewriter {
        functions = new Set();
        loopDepth = 0;
        loop;
        visit(expr) {
            if (!expr || this.functions.has(this.currentFunction))
                return expr;
            const id = b.getExpressionId(expr);
            if (runtimeShiftChainsOnly) {
                const loop = this.loop;
                if (loop && id === b.BinaryId && b.getExpressionInfo(expr).op === b.MulVecI64x2)
                    loop.multiplyCount++;
                if (loop && id === b.SIMDShiftId) {
                    const shift = b.getExpressionInfo(expr);
                    if (i64LaneShiftOps.has(shift.op) && b.getExpressionId(shift.shift) !== b.ConstId)
                        loop.runtimeShift = true;
                }
                if (loop && loop.multiplyCount >= 2 && loop.runtimeShift)
                    this.functions.add(this.currentFunction);
            }
            else if (id === b.BinaryId) {
                const { op } = b.getExpressionInfo(expr);
                const product = op === b.MulVecI64x2 ? allProducts || this.loopDepth > 0 :
                    allProducts && (op === b.MulVecI16x8 || op === b.MulVecI32x4);
                if (product)
                    this.functions.add(this.currentFunction);
            }
            if (id !== b.LoopId)
                return super.visit(expr);
            this.loopDepth++;
            const enclosing = this.loop;
            if (runtimeShiftChainsOnly)
                this.loop = { multiplyCount: 0, runtimeShift: false };
            const result = super.visit(expr);
            this.loop = enclosing;
            this.loopDepth--;
            return result;
        }
        rewrite(expr) {
            return expr;
        }
    }
    const products = new ProductFunctions(module);
    products.run();
    for (const func of products.functions)
        module.runPassesOnFunction(func, ["precompute-propagate", "simplify-locals", "vacuum"]);
}
export function mixedLaneStore(m, func, expr, allowDefaultRotates = true, tuneTwoInputs = false, tuneRotateMixer = false, averagePeriod, productSchedule, pipelineSeed, maskedSeed) {
    const store = b.getExpressionInfo(expr);
    const target = simdTarget();
    const engine = process.env["AS_SIMD_ENGINE"];
    const addressSetting = process.env["AS_SIMD_MIXED_ADDRESS_ARITH"];
    const addressMode = addressSetting === "1" ? "all" : addressSetting === undefined &&
        target === "arm64" && (engine === "v8" || engine === "jsc") ? "relative" : "none";
    if (store.id !== b.StoreId ||
        store.bytes !== 16 ||
        store.isAtomic ||
        store.offset < 0 ||
        store.offset > 0xfffffff7 ||
        !address(store.ptr, addressMode) ||
        m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory) ||
        m.getMemoryInfo().shared)
        return;
    const requested = process.env["AS_SIMD_MIXED_ROTATES"];
    const tunedRotates = allowDefaultRotates && requested === undefined &&
        (engine === "v8" || engine === "jsc" || engine === "wago");
    const defaultSchedule = tunedRotates && target === "x64";
    const armRotates = tunedRotates && target === "arm64";
    const rotateSchedule = requested ?? (defaultSchedule || armRotates ? (engine === "jsc" ? "gp" : "mixed") : "");
    const lowerRotates = rotateSchedule === "1" || rotateSchedule === "gp" || rotateSchedule === "mixed";
    const runtimeShiftMode = mixedRuntimeShiftMode();
    const variableRotates = !tuneRotateMixer &&
        (process.env["AS_SIMD_MIXED_VARIABLE_ROTATES"] ?? (armRotates ? "1" : "0")) === "1";
    const rotates = new Map();
    const byteRotateSetting = process.env["AS_SIMD_MIXED_BYTE_ROTATES"];
    const lowerByteRotates = lowerRotates && (byteRotateSetting ?? (armRotates ? "1" : "0")) === "1";
    const byteRotates = new Map();
    const scalarAssignments = new Set();
    let foldedCountAssignment = false;
    let hasVariableRotate = false;
    let reads;
    const temporary = (index) => {
        if (!reads) {
            const scan = new LocalReadCounts(m);
            scan.scan(func);
            reads = scan.complete ? scan.counts : new Map();
        }
        return reads.get(index) === 1;
    };
    let shifts = 0, rightShifts = 0, multiplies = 0, masks = 0, loads = 0;
    let runtimeShifts = 0;
    let inputXor = false;
    let compoundSeed = false;
    let combinedProductInputs = false;
    const seedSetting = process.env["AS_SIMD_MIXED_WORD_SEED"];
    const qualifySeed = tuneTwoInputs && seedSetting !== "0";
    const directInputs = new Set();
    let directLoads = 0, averages = 0, productAdds = 0, productBitwise = false, maskedSeeds = 0, maskedInputs = 0;
    const defined = new Set();
    const resolve = (expr) => productSchedule ? immutableConstantInput(m, expr) : expr;
    function supported(expr) {
        expr = resolve(expr);
        const n = b.getExpressionInfo(expr);
        const byteRotate = lowerByteRotates && matchWordByteRotate(n);
        if (byteRotate) {
            byteRotates.set(expr, byteRotate);
            return supported(byteRotate.input);
        }
        switch (n.id) {
            case b.LoadId: {
                const v = n;
                const pointer = b.getExpressionInfo(v.ptr);
                if (!v.offset && pointer.id === b.LocalGetId) {
                    directLoads++;
                    directInputs.add(pointer.index);
                }
                loads++;
                return (v.type === b.v128 &&
                    v.bytes === 16 &&
                    !v.isAtomic &&
                    v.offset >= 0 &&
                    v.offset <= 0xfffffff7 &&
                    address(v.ptr, addressMode));
            }
            case b.BlockId:
                return (n.type === b.v128 && n.children.every(supported));
            case b.ConstId:
                return n.type === b.v128;
            case b.UnaryId: {
                const u = n;
                if (averagePeriod && u.op === b.NotVec128)
                    return supported(u.value);
                return ([
                    b.SplatVecI64x2,
                    b.SplatVecI8x16,
                    b.SplatVecI16x8,
                    b.SplatVecI32x4,
                ].includes(u.op) && b.getExpressionId(resolve(u.value)) === b.ConstId);
            }
            case b.LocalGetId:
                return defined.has(n.index);
            case b.LocalSetId: {
                const d = n;
                if (!supported(d.value))
                    return false;
                defined.add(d.index);
                return true;
            }
            case b.SIMDTernaryId: {
                const v = n;
                const mask = b.getExpressionId(v.c);
                if (!maskedSeed || v.op !== b.BitselectVec128 ||
                    b.getExpressionId(v.a) !== b.LoadId || b.getExpressionId(v.b) !== b.LoadId ||
                    (mask !== b.ConstId && mask !== b.LoadId))
                    return false;
                maskedSeeds++;
                maskedInputs = mask === b.LoadId ? 3 : 2;
                return supported(v.a) && supported(v.b) && supported(v.c);
            }
            case b.BinaryId: {
                const v = n;
                if (averagePeriod && (v.op === b.AvgrUVecI8x16 || v.op === b.AvgrUVecI16x8)) {
                    averages++;
                    return supported(v.left) && supported(v.right);
                }
                if (lowerRotates) {
                    const rotate = matchI64LaneRotate(v, temporary) ?? (variableRotates ? matchVariableRotate(v) : undefined);
                    if (rotate) {
                        rotates.set(expr, rotate);
                        shifts += 2;
                        if ("count" in rotate) {
                            hasVariableRotate = true;
                            if (rotate.assignment)
                                scalarAssignments.add(rotate.assignment.index);
                        }
                        else if (variableRotates &&
                            b.getExpressionId(b.getExpressionInfo(v.left).shift) === b.LocalSetId) {
                            foldedCountAssignment = true;
                        }
                        return supported(rotate.input);
                    }
                }
                if (v.op === b.AndVec128)
                    masks++;
                if (v.op === b.MulVecI64x2)
                    multiplies++;
                if (productSchedule === "auto") {
                    if (v.op === b.AddVecI64x2 || v.op === b.SubVecI64x2)
                        productAdds++;
                    if (v.op === b.AndVec128 || v.op === b.OrVec128 || v.op === b.XorVec128)
                        productBitwise = true;
                    if (v.op === b.MulVecI64x2)
                        combinedProductInputs = [v.left, v.right].some(operand => {
                            const sum = b.getExpressionInfo(resolve(operand));
                            return sum.id === b.BinaryId && (sum.op === b.AddVecI64x2 || sum.op === b.SubVecI64x2) &&
                                b.getExpressionId(sum.left) === b.LoadId && b.getExpressionId(sum.right) === b.LoadId;
                        });
                }
                if (tuneTwoInputs && v.op === b.XorVec128 &&
                    b.getExpressionId(v.left) === b.LoadId && b.getExpressionId(v.right) === b.LoadId)
                    inputXor = true;
                if (qualifySeed && !compoundSeed &&
                    (b.getExpressionId(v.left) === b.BinaryId || b.getExpressionId(v.right) === b.BinaryId) &&
                    seedLoads(expr) === 2)
                    compoundSeed = true;
                return gp.has(v.op) && supported(v.left) && supported(v.right);
            }
            case b.SIMDShiftId: {
                const v = n;
                const kind = b.getExpressionId(v.shift);
                const runtime = runtimeShiftMode !== undefined && kind === b.LocalGetId && b.getExpressionType(v.shift) === b.i32;
                if (runtime)
                    runtimeShifts++;
                shifts++;
                if (v.op === b.ShrUVecI64x2)
                    rightShifts++;
                return (i64LaneShiftOps.has(v.op) &&
                    (kind === b.ConstId || runtime) &&
                    supported(v.vec));
            }
            default:
                return false;
        }
    }
    if (!supported(store.value) || (hasVariableRotate && foldedCountAssignment) || loads < 1 || loads > (maskedInputs || 2))
        return;
    if (runtimeShifts && (loads !== 1 || multiplies < 2 || scalarAssignments.size))
        return;
    const rotations = rotates.size + byteRotates.size;
    if (productSchedule && (multiplies !== 1 || directLoads !== loads || defined.size || masks || shifts || rotations))
        return;
    if (productSchedule === "auto" && (productAdds > 1 || productBitwise))
        return;
    const product = productSchedule === "auto" ? tunedI64ProductSchedule(loads, combinedProductInputs) : productSchedule;
    if (productSchedule && !product)
        return;
    if (averagePeriod && (!averages || loads !== 2 || directLoads !== 2 || directInputs.size !== 2 || rotations))
        return;
    if (tuneTwoInputs) {
        const qualified = compoundSeed || target === "arm64" && inputXor;
        if (!qualified || loads !== 2 || masks || rotations || multiplies !== 2 || shifts !== 3)
            return;
    }
    if (pipelineSeed && (!compoundSeed || directLoads !== 2 || directInputs.size !== 2))
        return;
    if (maskedSeed && (maskedSeeds !== 1 || loads !== maskedInputs || directLoads !== maskedInputs || directInputs.size !== maskedInputs ||
        multiplies < 2 || hasVariableRotate || foldedCountAssignment))
        return;
    if (maskedSeed?.tunedInputs !== undefined &&
        (maskedInputs !== maskedSeed.tunedInputs || multiplies !== 2 || shifts !== 3 || rightShifts !== 3 || masks || rotations))
        return;
    if (tuneRotateMixer && (loads !== 1 || masks || multiplies !== 2 || rotates.size !== 2 ||
        byteRotates.size || hasVariableRotate || shifts !== 6 || rightShifts !== 2))
        return;
    if (!averagePeriod && !productSchedule && multiplies < 2 && shifts < 8 && rotations < 2)
        return;
    if (defaultSchedule && rotations && multiplies < 2 && engine !== "jsc")
        return mixedLaneStore(m, func, expr, false);
    if (armRotates && rotations && (rotations < 2 || (multiplies < 2 && engine !== "v8")))
        return mixedLaneStore(m, func, expr, false);
    const twoLoads = averagePeriod || productSchedule || tuneTwoInputs || maskedSeed || process.env["AS_SIMD_MIXED_TWO_LOADS"] === "1";
    if (target !== "x64" && (masks !== 0 || (loads !== 1 && !(target === "arm64" && twoLoads))))
        return;
    const jsc = target === "x64" && engine === "jsc";
    if (loads === 2 && jsc && !twoLoads)
        return;
    let period = 2;
    if (!multiplies && (jsc ? masks > 0 : masks === 0))
        period = 4;
    const singleStreamProducts = loads === 1 && multiplies >= 2 &&
        process.env["AS_SIMD_JSC_MUL_PAIR"] !== "0";
    if (jsc && (multiplies >= 4 || singleStreamProducts))
        period = 1;
    if (target === "arm64") {
        const schedule = process.env["AS_SIMD_ARM_SCHEDULE"];
        if (schedule === "gp" || (schedule !== "mixed" && multiplies >= 8))
            period = 1;
    }
    if (rotations >= 2 && rotateSchedule === "gp")
        period = 1;
    if (rotations >= 2 && rotateSchedule === "mixed")
        period = defaultSchedule && engine === "v8" && multiplies >= 3 ? 1 : 2;
    const armByteStore = armRotates && engine === "v8" && byteRotateSetting === undefined && byteRotates.size >= 2;
    const armVectorStore = armRotates && rotations >= 2 && (engine === "jsc" || multiplies >= 3 || armByteStore);
    if (armVectorStore)
        period = 1;
    if (process.env["AS_SIMD_MIXED_WORD_MODE"] === "gp")
        period = 1;
    if (averagePeriod)
        period = averagePeriod;
    if (product)
        period = product === "gp" ? 1 : 2;
    if (pipelineSeed === "words")
        period = 1;
    if (maskedSeed)
        period = maskedSeed.allGp ? 1 : 2;
    if (runtimeShifts)
        period = runtimeShiftMode === "gp" ? 1 : 2;
    const combineInputs = tuneTwoInputs && engine === "jsc";
    const composeSeed = (seedSetting === "1" || compoundSeed) &&
        loads === 2 && directLoads === 2 && multiplies >= 2 && !scalarAssignments.size;
    const memorySchedule = maskedSeed ? maskedSeed.splitStores ? undefined : "store" : process.env["AS_SIMD_MIXED_WORD_MEMORY"] ??
        (compoundSeed ? "both" : combineInputs ? "load" : armVectorStore ? "store" : undefined);
    const vectorLoad = memorySchedule === "load" || memorySchedule === "both";
    const vectorStore = memorySchedule === "store" || memorySchedule === "both";
    const prepareInputs = vectorLoad && loads === 2 &&
        (process.env["AS_SIMD_MIXED_WORD_INPUTS"] ?? (combineInputs ? "1" : "0")) === "1";
    const sourceVectors = [];
    let nextHighSource = 0;
    const newLocal = () => raw._BinaryenFunctionAddVar(func, b.i64);
    const binary = (op, a, c) => raw._BinaryenBinary(m.ptr, op, a, c);
    const locals = new Map();
    for (const i of defined)
        locals.set(i, newLocal());
    const upper = period === 1 ? new Map([...defined].map((i) => [i, newLocal()])) : locals;
    const countSlots = new Map([...scalarAssignments].map(index => [
        index, [raw._BinaryenFunctionAddVar(func, b.i32), raw._BinaryenFunctionAddVar(func, b.i32)],
    ]));
    const scalar = (expr, high) => {
        if (!countSlots.size)
            return m.copyExpression(expr);
        const n = b.getExpressionInfo(expr);
        if (n.id === b.LocalGetId) {
            const index = n.index;
            return m.local.get(countSlots.get(index)?.[Number(high)] ?? index, b.i32);
        }
        if (n.id === b.BinaryId) {
            const { left, right } = n;
            return m.i32.add(scalar(left, high), scalar(right, high));
        }
        return m.copyExpression(expr);
    };
    const extractWord = (high, vector) => {
        if (high)
            return m.i64x2.extract_lane(m.local.get(sourceVectors[nextHighSource++], b.v128), 1);
        const slot = raw._BinaryenFunctionAddVar(func, b.v128);
        sourceVectors.push(slot);
        return m.i64x2.extract_lane(m.local.tee(slot, vector(), b.v128), 0);
    };
    const loadVector = (load) => m.v128.load(load.offset, load.align, scalar(load.ptr, false));
    const isAverage = (op) => op === b.AvgrUVecI8x16 || op === b.AvgrUVecI16x8;
    function packedAverage(v, high, floor) {
        const left = newLocal(), right = newLocal();
        const a = () => m.local.get(left, b.i64), c = () => m.local.get(right, b.i64);
        const laneMask = v.op === b.AvgrUVecI8x16 ? -0x0101010101010102n : -0x0001000100010002n;
        const half = m.i64.shr_u(m.i64.and(m.i64.xor(a(), c()), m.i64.const(laneMask)), m.i64.const(1));
        const input = (expr) => floor ? m.i64.xor(lane(expr, high), m.i64.const(-1)) : lane(expr, high);
        return m.block(null, [
            m.local.set(left, input(v.left)),
            m.local.set(right, input(v.right)),
            floor ? m.i64.add(m.i64.and(a(), c()), half) : m.i64.sub(m.i64.or(a(), c()), half),
        ], b.i64);
    }
    function lane(expr, high) {
        expr = resolve(expr);
        const byteRotate = byteRotates.get(expr);
        if (byteRotate) {
            const word = lane(byteRotate.input, high);
            const distance = byteRotate.distances[high ? 1 : 0];
            return distance ? m.i64.rotr(word, m.i64.const(distance)) : word;
        }
        const n = b.getExpressionInfo(expr);
        const slots = high ? upper : locals;
        switch (n.id) {
            case b.BlockId:
                return m.block(null, n.children.map((x) => lane(x, high)), b.i64);
            case b.LoadId: {
                const v = n;
                if (vectorLoad)
                    return extractWord(high, () => loadVector(v));
                return m.i64.load(v.offset + (high ? 8 : 0), Math.min(v.align, 8), scalar(v.ptr, high));
            }
            case b.LocalGetId:
                return m.local.get(slots.get(n.index), b.i64);
            case b.LocalSetId: {
                const d = n;
                const slot = slots.get(d.index);
                const value = lane(d.value, high);
                return d.isTee
                    ? m.local.tee(slot, value, b.i64)
                    : m.local.set(slot, value);
            }
            case b.ConstId: {
                const bytes = n.value;
                const bits = new DataView(Uint8Array.from(bytes).buffer).getBigInt64(high ? 8 : 0, true);
                return m.i64.const(bits);
            }
            case b.UnaryId: {
                const u = n;
                if (u.op === b.NotVec128) {
                    const value = b.getExpressionInfo(u.value);
                    if (value.id === b.BinaryId && isAverage(value.op))
                        return packedAverage(value, high, true);
                    return m.i64.xor(lane(u.value, high), m.i64.const(-1));
                }
                if (u.op === b.SplatVecI64x2)
                    return m.copyExpression(resolve(u.value));
                const width = u.op === b.SplatVecI8x16 ? 8 : u.op === b.SplatVecI16x8 ? 16 : 32;
                const value = b.getExpressionInfo(resolve(u.value))
                    .value;
                const repeated = 0xffffffffffffffffn / ((1n << BigInt(width)) - 1n);
                return m.i64.const(BigInt.asIntN(64, repeated * BigInt.asUintN(width, BigInt(value))));
            }
            case b.SIMDTernaryId: {
                const v = n;
                if (maskedSeed?.mode === "vector")
                    return extractWord(high, () => m.copyExpression(expr));
                if (maskedSeed?.parallelMask && b.getExpressionId(v.c) === b.ConstId) {
                    const mask = lane(v.c, high);
                    return m.i64.or(m.i64.and(lane(v.a, high), mask), m.i64.and(lane(v.b, high), m.i64.xor(m.copyExpression(mask), m.i64.const(-1))));
                }
                return selectWord(m, lane(v.a, high), lane(v.b, high), lane(v.c, high), newLocal());
            }
            case b.BinaryId: {
                const v = n;
                if (averagePeriod && isAverage(v.op))
                    return packedAverage(v, high, false);
                if (composeSeed && vectorLoad && seedLoads(expr) === 2)
                    return extractWord(high, () => m.copyExpression(expr));
                const rotate = rotates.get(expr);
                if (prepareInputs && [b.XorVec128, b.AndVec128, b.OrVec128, b.AddVecI64x2, b.SubVecI64x2].includes(v.op) &&
                    b.getExpressionId(v.left) === b.LoadId && b.getExpressionId(v.right) === b.LoadId) {
                    return extractWord(high, () => binary(v.op, loadVector(b.getExpressionInfo(v.left)), loadVector(b.getExpressionInfo(v.right))));
                }
                if (!rotate)
                    return binary(gp.get(v.op), lane(v.left, high), lane(v.right, high));
                const word = lane(rotate.input, high);
                if ("distance" in rotate)
                    return m.i64.rotl(word, m.i64.const(rotate.distance));
                let count = scalar(rotate.count, high);
                if (rotate.assignment)
                    count = m.local.tee(countSlots.get(rotate.assignment.index)[Number(high)], count, b.i32);
                const distance = m.i64.extend_u(count);
                return rotate.right ? m.i64.rotr(word, distance) : m.i64.rotl(word, distance);
            }
            default: {
                const v = n;
                const count = b.getExpressionInfo(v.shift);
                const word = lane(v.vec, high);
                return count.id === b.ConstId ? shiftI64Lane(m, v.op, word, count.value) :
                    shiftRuntimeI64Lane(m, v.op, word, v.shift);
            }
        }
    }
    const low = newLocal();
    const dst = () => m.copyExpression(store.ptr);
    const align = Math.min(store.align, 8);
    const pack = (lo, hi) => m.i64x2.replace_lane(m.i64x2.splat(lo), 1, hi);
    const lowWord = () => m.local.get(low, b.i64);
    const lowValue = lane(store.value, false);
    const highValue = lane(store.value, true);
    return {
        period,
        interleaveInputs: (productSchedule || pipelineSeed || maskedSeed || period > 1 && (loads === 1 && directLoads === 1 || averagePeriod)) &&
            !runtimeShifts && !hasVariableRotate && !foldedCountAssignment ? [...directInputs] : undefined,
        body: m.block(null, [
            ...[...countSlots].flatMap(([index, copies]) => copies.map(copy => m.local.set(copy, m.local.get(index, b.i32)))),
            m.local.set(low, lowValue),
            ...(vectorStore ? [m.v128.store(store.offset, store.align, dst(), pack(lowWord(), highValue))] : [
                m.i64.store(store.offset + 8, align, dst(), highValue),
                m.i64.store(store.offset, align, dst(), lowWord()),
            ]),
            ...[...countSlots].map(([index, [, upper]]) => m.local.set(index, m.local.get(upper, b.i32))),
            ...(period === 1
                ? [...defined].map((i) => m.local.set(i, pack(m.local.get(locals.get(i), b.i64), m.local.get(upper.get(i), b.i64))))
                : []),
        ]),
    };
}
