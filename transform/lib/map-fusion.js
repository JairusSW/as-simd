import b from "assemblyscript/binaryen";
import { binary, constant, countedLoop, local } from "./byte-loop.js";
import { i64LaneShiftOps, LocalReadCounts, matchI64LaneRotate, matchVariableRotate, selectWord, shiftI64Lane, shiftRuntimeI64Lane } from "./mixed-lanes.js";
import { matchWordByteRotate } from "./byte-rotate.js";
import { exactMapSchedule, simdTarget, targetScheduleEnabled } from "./target.js";
import { ExpressionRewriter } from "./visitor.js";
import { scanByteTable } from "./scan-byte-table.js";
import { packedComparisonThreshold, saturatedThreshold, wordThresholdFlags } from "./saturated-threshold.js";
import { HoistVectorLoads } from "./grouped-stores.js";
import { byteMapChain, replicatedByteWords } from "./byte-map-chain.js";
function node(expr, id) {
    return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) : undefined;
}
const splats = new Set([b.SplatVecI8x16, b.SplatVecI16x8, b.SplatVecI32x4, b.SplatVecI64x2,
    b.SplatVecF32x4, b.SplatVecF64x2]);
function mapShiftLocal(expr) {
    const complement = binary(expr, b.SubInt32);
    return complement && b.getExpressionId(complement.left) === b.ConstId ? local(complement.right) : local(expr);
}
function vectorInputs(value, closeTemporaries, runtimeInputs = process.env["AS_SIMD_MAP_RUNTIME_INPUTS"] === "1", maxLoadOffset = 0) {
    const loads = [];
    const reads = new Set();
    const temporaries = new Set();
    const temporaryReads = new Map();
    let variableRotate = false;
    function pure(expr) {
        const n = b.getExpressionInfo(expr);
        if (n.id === b.ConstId)
            return true;
        if (n.type !== b.v128)
            return false;
        switch (n.id) {
            case b.LocalGetId: {
                const { index } = n;
                if (temporaries.has(index))
                    temporaryReads.set(index, (temporaryReads.get(index) ?? 0) + 1);
                else
                    reads.add(index);
                return true;
            }
            case b.LocalSetId: {
                const set = n;
                if (!closeTemporaries || !set.isTee || !pure(set.value))
                    return false;
                temporaries.add(set.index);
                return true;
            }
            case b.LoadId: {
                const input = n;
                if (loads.length >= 4 || input.isAtomic || input.bytes !== 16 || input.offset < 0 ||
                    input.offset > maxLoadOffset)
                    return false;
                loads.push(input);
                return true;
            }
            case b.UnaryId: {
                const unary = n;
                if (runtimeInputs && splats.has(unary.op) && b.getExpressionId(unary.value) === b.LocalGetId) {
                    reads.add(b.getExpressionInfo(unary.value).index);
                    return true;
                }
                return (unary.op === b.SplatVecI64x2 && b.getExpressionId(unary.value) === b.GlobalGetId) ||
                    pure(unary.value);
            }
            case b.SIMDShiftId: {
                const shift = n;
                if (b.getExpressionId(shift.shift) === b.ConstId)
                    return pure(shift.vec);
                const count = runtimeInputs ? mapShiftLocal(shift.shift) : undefined;
                if (count === undefined)
                    return false;
                reads.add(count);
                return pure(shift.vec);
            }
            case b.BinaryId:
            case b.SIMDShuffleId: {
                const pair = n;
                if (runtimeInputs && n.id === b.BinaryId && !variableRotate)
                    variableRotate = !!matchVariableRotate(pair);
                return pure(pair.left) && pure(pair.right);
            }
            case b.SIMDTernaryId: {
                const ternary = n;
                return pure(ternary.a) && pure(ternary.b) && pure(ternary.c);
            }
            default:
                return false;
        }
    }
    if (!pure(value) || !loads.length || (temporaries.size &&
        ([...temporaries].some(index => reads.has(index)) || !closeTemporaries?.(temporaries, temporaryReads))))
        return;
    return { loads, reads, temporaries, variableRotate };
}
function scale(expr, index, shiftBy = 4) {
    const shift = binary(expr, b.ShlInt32);
    return !!shift && local(shift.left) === index && constant(shift.right, shiftBy);
}
function mapAddress(ptr, index, sharedOffset, shiftBy = 4) {
    const address = binary(ptr, b.AddInt32);
    if (!address)
        return;
    for (const [base, delta] of [[address.left, address.right], [address.right, address.left]]) {
        const pointer = local(base);
        if (pointer === undefined)
            continue;
        if (scale(delta, index, shiftBy) || (sharedOffset !== undefined && local(delta) === sharedOffset))
            return { pointer };
        const offset = node(delta, b.LocalSetId);
        if (sharedOffset === undefined && offset?.isTee && scale(offset.value, index, shiftBy))
            return { pointer, offset: offset.index };
    }
    return undefined;
}
function packedMapInput(loads, index) {
    const shift = loads.length === 2 ? 5 : loads.length === 4 ? 6 : 0;
    if (!shift || loads.some((load, i) => load.offset !== i * 16))
        return;
    const tee = node(loads[0].ptr, b.LocalSetId);
    const address = mapAddress(tee?.isTee ? tee.value : loads[0].ptr, index, undefined, shift);
    if (!address || address.offset !== undefined)
        return;
    for (const load of loads.slice(1)) {
        if (tee?.isTee && local(load.ptr) === tee.index)
            continue;
        const same = mapAddress(load.ptr, index, undefined, shift);
        if (same?.pointer !== address.pointer || same.offset !== undefined)
            return;
    }
    return { source: address.pointer, shift, baseLocal: tee?.isTee ? tee.index : undefined };
}
function mapLoop(init, expr, closeTemporaries, runtimeInputs, maxLoadOffset = 0, packed = false) {
    const loop = countedLoop(init, expr, true);
    if (!loop)
        return;
    const { write, index } = loop;
    const store = node(write, b.StoreId);
    if (!store || store.isAtomic || store.bytes !== 16 || store.offset)
        return;
    const address = mapAddress(store.ptr, index);
    if (!address)
        return;
    const { pointer: dst, offset } = address;
    const inputs = vectorInputs(store.value, closeTemporaries, runtimeInputs, maxLoadOffset);
    if (!inputs)
        return;
    const sources = [];
    const packedInput = packed ? packedMapInput(inputs.loads, index) : undefined;
    if (packed && !packedInput)
        return;
    for (const load of inputs.loads) {
        if (packedInput) {
            sources.push(packedInput.source);
            continue;
        }
        const read = mapAddress(load.ptr, index, offset);
        if (!read || read.offset !== undefined)
            return;
        sources.push(read.pointer);
    }
    const dstReads = sources.filter(src => src === dst).length;
    return { ...loop, sources, dst, dstReads, offset, packedInput, value: store.value, loads: inputs.loads,
        reads: inputs.reads, temporaries: inputs.temporaries, variableRotate: inputs.variableRotate };
}
function exactMaskedBlend(first, next) {
    const select = node(next.value, b.SIMDTernaryId);
    if (select?.op !== b.BitselectVec128)
        return false;
    if (binary(first.value, b.AvgrUVecI8x16)) {
        return !!binary(select.a, b.AddSatUVecI8x16) && !!binary(select.c, b.GtUVecI8x16);
    }
    return !!binary(first.value, b.AddSatSVecI16x8) && !!binary(select.a, b.MinSVecI16x8) &&
        !!binary(select.c, b.GtSVecI16x8);
}
function countDelta(value, accumulator) {
    const add = binary(value, b.AddInt32);
    if (!add)
        return 0;
    return local(add.left) === accumulator ? add.right :
        local(add.right) === accumulator ? add.left : 0;
}
function countPredicate(delta) {
    const count = node(delta, b.UnaryId);
    if (count?.op !== b.PopcntInt32)
        return;
    const mask = node(count.value, b.UnaryId);
    if (mask && [b.BitmaskVecI8x16, b.BitmaskVecI16x8,
        b.BitmaskVecI32x4, b.BitmaskVecI64x2].includes(mask.op))
        return mask;
    return undefined;
}
export function populationLanes(delta) {
    const wrap = node(delta, b.UnaryId);
    const sum = wrap?.op === b.WrapInt64 ? binary(wrap.value, b.AddInt64) : undefined;
    if (!sum)
        return;
    const extract = (expr) => {
        const count = node(expr, b.UnaryId);
        const lane = count?.op === b.PopcntInt64 ? node(count.value, b.SIMDExtractId) : undefined;
        return lane?.op === b.ExtractLaneVecI64x2 ? lane : undefined;
    };
    const first = extract(sum.left), second = extract(sum.right);
    if (!first || !second || first.index === second.index)
        return;
    return [first, second];
}
export function populationInput(delta, close) {
    const lanes = populationLanes(delta);
    if (!lanes)
        return;
    const [first, second] = lanes;
    const write = node(first.vec, b.LocalSetId), read = node(second.vec, b.LocalGetId);
    if (write?.isTee && read?.index === write.index &&
        close(new Set([write.index]), new Map([[write.index, 1]])))
        return write.value;
    return undefined;
}
function reductionLoop(seed, init, expr, allowCount, closePopulation) {
    const loop = countedLoop(init, expr, true);
    const initial = node(seed, b.LocalSetId);
    if (!loop || !initial || initial.isTee)
        return;
    const type = b.getExpressionType(initial.value);
    const count = type === b.i32 && allowCount;
    if (type !== b.v128 && !count)
        return;
    if (!node(initial.value, b.ConstId)) {
        const literal = node(initial.value, b.UnaryId);
        if (count || !literal || ![b.SplatVecI8x16, b.SplatVecI16x8, b.SplatVecI32x4,
            b.SplatVecI64x2, b.SplatVecF32x4, b.SplatVecF64x2].includes(literal.op) ||
            !node(literal.value, b.ConstId))
            return;
    }
    const update = node(loop.write, b.LocalSetId);
    if (!update || update.isTee || update.index !== initial.index || b.getExpressionType(update.value) !== type)
        return;
    const delta = count ? countDelta(update.value, update.index) : 0;
    const mask = delta ? countPredicate(delta) : undefined;
    const population = delta && !mask && closePopulation ? populationInput(delta, closePopulation) : undefined;
    const expression = count ? mask?.value ?? population : update.value;
    if (!expression)
        return;
    const inputs = vectorInputs(expression);
    if (count)
        inputs?.reads.add(update.index);
    if (!inputs || inputs.loads.length !== 1 || !inputs.reads.has(update.index))
        return;
    const address = mapAddress(inputs.loads[0].ptr, loop.index);
    if (!address || address.offset !== undefined)
        return;
    return { ...loop, source: address.pointer, offset: undefined, accumulator: update.index,
        value: update.value, seed, reads: inputs.reads, mask, population };
}
function scanLoop(init, expr) {
    const loop = countedLoop(init, expr);
    if (!loop)
        return;
    const { index, write } = loop;
    const update = node(write, b.LocalSetId);
    if (!update || update.isTee)
        return;
    const mask = countPredicate(countDelta(update.value, update.index));
    if (!mask || mask.op !== b.BitmaskVecI8x16)
        return;
    let source;
    let scratch;
    function predicate(value) {
        const n = b.getExpressionInfo(value);
        if (n.type !== b.v128)
            return false;
        switch (n.id) {
            case b.ConstId:
                return true;
            case b.LoadId: {
                const load = n;
                const ptr = binary(load.ptr, b.AddInt32);
                if (source !== undefined || load.bytes !== 16 || load.offset || load.isAtomic ||
                    !ptr || !scale(ptr.right, index))
                    return false;
                source = local(ptr.left);
                return source !== undefined;
            }
            case b.LocalSetId: {
                const set = n;
                if (!set.isTee || b.getExpressionId(set.value) !== b.LoadId || !predicate(set.value))
                    return false;
                scratch = set.index;
                return true;
            }
            case b.LocalGetId:
                return n.index === scratch;
            case b.BinaryId: {
                const op = n;
                return predicate(op.left) && predicate(op.right);
            }
            case b.UnaryId: {
                const unary = n;
                return unary.op === b.SplatVecI8x16 && !!node(unary.value, b.ConstId) || predicate(unary.value);
            }
            default:
                return false;
        }
    }
    if (!predicate(mask.value) || source === undefined)
        return;
    return { ...loop, source, mask, scratch, accumulator: update.index, value: update.value };
}
const byteComparisons = new Set([b.EqVecI8x16, b.NeVecI8x16,
    b.LtSVecI8x16, b.LtUVecI8x16, b.LeSVecI8x16, b.LeUVecI8x16,
    b.GtSVecI8x16, b.GtUVecI8x16, b.GeSVecI8x16, b.GeUVecI8x16]);
const halfwordComparisons = new Set([b.EqVecI16x8, b.NeVecI16x8,
    b.LtSVecI16x8, b.LtUVecI16x8, b.LeSVecI16x8, b.LeUVecI16x8,
    b.GtSVecI16x8, b.GtUVecI16x8, b.GeSVecI16x8, b.GeUVecI16x8]);
function isLaneMask(expr, comparisons = byteComparisons) {
    const value = node(expr, b.BinaryId);
    if (value)
        return comparisons.has(value.op) ||
            ([b.AndVec128, b.OrVec128, b.XorVec128].includes(value.op) &&
                isLaneMask(value.left, comparisons) && isLaneMask(value.right, comparisons));
    const unary = node(expr, b.UnaryId);
    return unary?.op === b.NotVec128 && isLaneMask(unary.value, comparisons);
}
function splatByte(expr) {
    const splat = node(expr, b.UnaryId);
    if (splat?.op === b.SplatVecI8x16) {
        const value = node(splat.value, b.ConstId)?.value;
        return typeof value === "number" ? value & 255 : undefined;
    }
    const literal = node(expr, b.ConstId);
    const bytes = literal?.value;
    return literal?.type === b.v128 && Array.isArray(bytes) && bytes.every(v => v === bytes[0])
        ? bytes[0] : undefined;
}
function isContinuationMask(scan) {
    return highBytePrefix(scan) === 128;
}
function highBytePrefix(scan) {
    if (scan.scratch !== undefined)
        return;
    const eq = binary(scan.mask.value, b.EqVecI8x16);
    if (!eq)
        return;
    const right = splatByte(eq.right);
    const prefix = right ?? splatByte(eq.left);
    if (prefix === undefined || (prefix & 63) !== 0)
        return;
    const masked = binary(right === undefined ? eq.right : eq.left, b.AndVec128);
    if (!masked)
        return;
    const rhs = splatByte(masked.right);
    if ((rhs ?? splatByte(masked.left)) !== 192 ||
        b.getExpressionId(rhs === undefined ? masked.right : masked.left) !== b.LoadId)
        return;
    return prefix;
}
function scanBytes(scan) {
    const bytes = new Set();
    function read(expr) {
        const or = binary(expr, b.OrVec128);
        if (or)
            return read(or.left) && read(or.right);
        const eq = binary(expr, b.EqVecI8x16);
        if (!eq)
            return false;
        const byte = splatByte(eq.right);
        const source = b.getExpressionInfo(eq.left);
        if (byte === undefined ||
            !(source.id === b.LoadId || source.id === b.LocalSetId || source.id === b.LocalGetId))
            return false;
        bytes.add(byte);
        return true;
    }
    return read(scan.mask.value) ? bytes : undefined;
}
function sharedScanBytes(scans) {
    const masks = scans.map(scanBytes);
    const differences = new Map();
    const reused = new Set();
    for (const [i, mask] of masks.entries()) {
        if (!mask || reused.has(i))
            continue;
        const from = masks.findIndex((other, j) => !!other && !differences.has(j) &&
            other.size < mask.size && [...other].every(byte => mask.has(byte)));
        if (from === -1)
            continue;
        reused.add(from);
        differences.set(i, { from, bytes: [...mask].filter(byte => !masks[from].has(byte)) });
    }
    return differences;
}
function scanGroup(children, start) {
    const scans = [];
    for (let i = start; i + 1 < children.length && scans.length < 4; i += 2) {
        const scan = scanLoop(children[i], children[i + 1]);
        const first = scans[0];
        if (!scan || (first && (scan.source !== first.source || scan.blocks !== first.blocks)))
            break;
        const group = [...scans, scan];
        const indices = new Set(group.map(other => other.index));
        const control = new Set([scan.source, scan.blocks, ...indices]);
        const accumulators = new Set(group.map(other => other.accumulator));
        if (indices.has(scan.source) || indices.has(scan.blocks) || accumulators.size !== group.length ||
            group.some(other => control.has(other.accumulator)))
            break;
        scans.push(scan);
    }
    return scans;
}
function loopLocals(stages) {
    const indices = new Set(stages.map(stage => stage.index));
    const offsets = new Set(stages.flatMap(stage => stage.offset === undefined ? [] : [stage.offset]));
    return { indices, offsets };
}
function invariantBases(stages, reductions = []) {
    const { indices, offsets } = loopLocals([...stages, ...reductions]);
    const invariants = new Set(stages.flatMap(stage => [stage.blocks, stage.dst, ...stage.sources, ...stage.reads]));
    if (stages.some(stage => {
        const local = stage.packedInput?.baseLocal;
        return local !== undefined && (indices.has(local) || offsets.has(local) || invariants.has(local) ||
            stages.some(other => other.temporaries.has(local)) ||
            reductions.some(other => other.accumulator === local || other.reads.has(local)));
    }))
        return false;
    return ![...indices].some(n => invariants.has(n) || offsets.has(n)) &&
        ![...offsets].some(n => invariants.has(n)) &&
        !reductions.some(({ accumulator, reads }) => invariants.has(accumulator) || indices.has(accumulator) || offsets.has(accumulator) ||
            [...reads].some(read => indices.has(read) || offsets.has(read)));
}
function outputMaps(children, start, first, limit, forward, closeTemporaries, runtimeInputs) {
    const stages = [first];
    const exactAliases = forward?.exactAliases;
    if (!exactAliases && first.sources.includes(first.dst))
        return stages;
    const outputs = new Map([[first.dst, 1]]);
    const sources = new Set(first.sources);
    const scanLimit = Math.max(limit, forward?.joinLimit ?? 0);
    let matched = 1;
    let chain = true;
    for (let i = start + 2; i + 1 < children.length && stages.length < scanLimit; i += 2) {
        const next = mapLoop(children[i], children[i + 1], closeTemporaries, runtimeInputs);
        if (!next || next.blocks !== first.blocks || outputs.has(next.dst) ||
            (!exactAliases && (sources.has(next.dst) || next.sources.includes(next.dst))) ||
            !invariantBases([...stages, next]))
            break;
        const previous = next.sources.reduce((mask, src) => mask | (outputs.get(src) ?? 0), 0);
        if (forward ? !previous && !forward.joinLimit : previous || !next.sources.some(src => sources.has(src)))
            break;
        const ancestry = previous | (1 << stages.length);
        const complete = ancestry === (1 << (stages.length + 1)) - 1;
        const fourPassJoin = forward?.joinLimit === 4 && stages.length === 3 && complete &&
            new Set(next.sources.filter(src => outputs.has(src))).size >= 2;
        stages.push(next);
        outputs.set(next.dst, ancestry);
        for (const src of next.sources)
            sources.add(src);
        chain &&= previous !== 0;
        const stageLimit = chain || !forward ? limit :
            forward.fourClosedOnly ? Math.min(forward.joinLimit, 3) : forward.joinLimit;
        if (fourPassJoin || (stages.length <= stageLimit && (!forward || chain || complete)))
            matched = stages.length;
    }
    return stages.slice(0, matched);
}
const wordOperations = new Set([b.AndVec128, b.OrVec128, b.XorVec128, b.AndNotVec128]);
const wordArithmetic = new Set([b.AddVecI64x2, b.SubVecI64x2, b.MulVecI64x2]);
function wordByteRotate(expr) {
    if (process.env["AS_SIMD_MIXED_BYTE_ROTATES"] !== "1")
        return;
    return matchWordByteRotate(expr);
}
function sharedWordMap(expr, arithmetic, locals = new Set()) {
    const n = b.getExpressionInfo(expr);
    const byteRotate = arithmetic && wordByteRotate(n);
    if (byteRotate)
        return sharedWordMap(byteRotate.input, arithmetic, locals);
    if (n.id === b.LoadId)
        return true;
    if (n.id === b.ConstId)
        return n.type === b.v128;
    if (arithmetic && n.id === b.LocalGetId)
        return locals.has(n.index);
    if (arithmetic && n.id === b.LocalSetId) {
        const set = n;
        if (!set.isTee || !sharedWordMap(set.value, arithmetic, locals))
            return false;
        locals.add(set.index);
        return true;
    }
    if (arithmetic && n.id === b.UnaryId) {
        const splat = n;
        if (splat.op !== b.SplatVecI64x2)
            return false;
        const scalar = b.getExpressionId(splat.value);
        return scalar === b.ConstId || scalar === b.GlobalGetId || scalar === b.LocalGetId;
    }
    if (arithmetic && n.id === b.SIMDShiftId) {
        const shift = n;
        return i64LaneShiftOps.has(shift.op) &&
            (b.getExpressionId(shift.shift) === b.ConstId || mapShiftLocal(shift.shift) !== undefined) &&
            sharedWordMap(shift.vec, arithmetic, locals);
    }
    if (n.id === b.SIMDTernaryId) {
        const select = n;
        return select.op === b.BitselectVec128 && sharedWordMap(select.a, arithmetic, locals) &&
            sharedWordMap(select.b, arithmetic, locals) && sharedWordMap(select.c, arithmetic, locals);
    }
    if (n.id !== b.BinaryId)
        return false;
    const op = n;
    return (wordOperations.has(op.op) || (arithmetic && wordArithmetic.has(op.op))) &&
        sharedWordMap(op.left, arithmetic, locals) && sharedWordMap(op.right, arithmetic, locals);
}
function wordMultiplyCount(expr) {
    const byteRotate = process.env["AS_SIMD_MIXED_BYTE_ROTATES"] === "1" && matchWordByteRotate(b.getExpressionInfo(expr));
    if (byteRotate)
        return wordMultiplyCount(byteRotate.input);
    const tee = node(expr, b.LocalSetId);
    if (tee)
        return wordMultiplyCount(tee.value);
    const shift = node(expr, b.SIMDShiftId);
    if (shift)
        return wordMultiplyCount(shift.vec);
    const select = node(expr, b.SIMDTernaryId);
    if (select)
        return wordMultiplyCount(select.a) + wordMultiplyCount(select.b) + wordMultiplyCount(select.c);
    const op = node(expr, b.BinaryId);
    return op ? Number(op.op === b.MulVecI64x2) + wordMultiplyCount(op.left) + wordMultiplyCount(op.right) : 0;
}
function vectorSeed(expr, sources, vectors) {
    if (sources.length < 2)
        return;
    let seed;
    let next = 0;
    function visit(value) {
        const n = b.getExpressionInfo(value);
        const byteRotate = wordByteRotate(n);
        if (byteRotate) {
            visit(byteRotate.input);
            return 0;
        }
        if (n.id === b.LoadId)
            return Number(vectors.has(sources[next++]));
        if (n.id === b.LocalSetId) {
            visit(n.value);
        }
        else if (n.id === b.SIMDShiftId) {
            visit(n.vec);
        }
        else if (n.id === b.SIMDTernaryId) {
            const select = n;
            const first = next;
            const yes = visit(select.a), no = visit(select.b), mask = visit(select.c);
            if (yes && no && mask) {
                const count = yes + no + mask;
                if (!seed || count > seed.count)
                    seed = { expr: value, first, count };
                return count;
            }
        }
        else if (n.id === b.BinaryId) {
            const op = n;
            const first = next;
            const left = visit(op.left);
            const right = visit(op.right);
            if (left && right &&
                (op.op === b.AddVecI64x2 || op.op === b.SubVecI64x2 || wordOperations.has(op.op))) {
                const count = left + right;
                if (!seed || count > seed.count)
                    seed = { expr: value, first, count };
                return count;
            }
        }
        return 0;
    }
    visit(expr);
    return seed;
}
function mapWord(m, expr, lane, load, temporary, slot, lowerRotates, steps, input) {
    let next = 0;
    function emit(expr) {
        if (input?.expr === expr && next === input.first) {
            next += input.count;
            return m.i64x2.extract_lane(m.local.get(input.vector, b.v128), lane);
        }
        const n = b.getExpressionInfo(expr);
        const byteRotate = wordByteRotate(n);
        if (byteRotate) {
            const word = emit(byteRotate.input);
            const distance = byteRotate.distances[lane];
            return distance ? m.i64.rotr(word, m.i64.const(distance)) : word;
        }
        if (n.id === b.LoadId)
            return load(next++);
        if (n.id === b.LocalGetId)
            return m.local.get(temporary(n.index), b.i64);
        if (n.id === b.LocalSetId) {
            const set = n;
            const value = emit(set.value);
            const local = temporary(set.index, true);
            if (!steps)
                return m.local.tee(local, value, b.i64);
            steps.push(m.local.set(local, value));
            return m.local.get(local, b.i64);
        }
        if (n.id === b.UnaryId)
            return m.copyExpression(n.value);
        if (n.id === b.ConstId) {
            const bytes = n.value;
            let bits = 0n;
            for (let i = 0; i < 8; i++)
                bits |= BigInt(bytes[lane * 8 + i] & 255) << BigInt(i * 8);
            return m.i64.const(BigInt.asIntN(64, bits));
        }
        if (n.id === b.SIMDShiftId) {
            const shift = n;
            const count = b.getExpressionInfo(shift.shift);
            const word = emit(shift.vec);
            return count.id === b.ConstId ? shiftI64Lane(m, shift.op, word, count.value) :
                shiftRuntimeI64Lane(m, shift.op, word, shift.shift);
        }
        if (n.id === b.SIMDTernaryId) {
            const select = n;
            return selectWord(m, emit(select.a), emit(select.b), emit(select.c), slot());
        }
        const op = n;
        const rotate = lowerRotates && matchI64LaneRotate(op);
        if (rotate)
            return m.i64.rotl(emit(rotate.input), m.i64.const(rotate.distance));
        const variable = lowerRotates && matchVariableRotate(op);
        if (variable && !variable.assignment) {
            const word = emit(variable.input);
            const distance = m.i64.extend_u(m.copyExpression(variable.count));
            return variable.right ? m.i64.rotr(word, distance) : m.i64.rotl(word, distance);
        }
        const left = emit(op.left);
        const right = emit(op.right);
        switch (op.op) {
            case b.AndVec128: return m.i64.and(left, right);
            case b.OrVec128: return m.i64.or(left, right);
            case b.XorVec128: return m.i64.xor(left, right);
            case b.AndNotVec128: return m.i64.and(left, m.i64.xor(right, m.i64.const(-1)));
            case b.AddVecI64x2: return m.i64.add(left, right);
            case b.SubVecI64x2: return m.i64.sub(left, right);
            case b.MulVecI64x2: return m.i64.mul(left, right);
            default: throw new Error("Unsupported packed map operation");
        }
    }
    return emit(expr);
}
const wordOutputSchedules = new Set(["words", "words2", "word-pack", "word-extract", "word-gather",
    "words-pipeline2", "words-pipeline4", "words-index", "words-pipeline-index", "words-pipeline-vector",
    "words-pipeline-shared", "words-pipeline-shared-first", "words-pipeline-vector2",
    "words-pipeline-stagger2", "words-pipeline-stagger4", "words-pipeline-stores",
    "words-pipeline-stores-first", "words-pipeline-stores-cursors", "words-pipeline-stores-preload"]);
const outputSchedules = new Set(["1", "4", "mixed", "extract", ...wordOutputSchedules]);
class SubstituteLoad extends ExpressionRewriter {
    replace(value, privateLoads) {
        this.replacements = privateLoads;
        this.index = 0;
        return this.visit(this.module.copyExpression(value));
    }
    replacements = [];
    index = 0;
    rewrite(expr) {
        return b.getExpressionId(expr) === b.LoadId ? this.replacements[this.index++] : expr;
    }
}
class ShareMapLoads extends ExpressionRewriter {
    slots;
    loaded = new Set();
    constructor(module, slots) {
        super(module);
        this.slots = slots;
    }
    share(expr) {
        return this.visit(expr);
    }
    rewrite(expr) {
        const load = node(expr, b.LoadId);
        if (load?.type !== b.v128)
            return expr;
        const pointer = local(load.ptr);
        const saved = pointer === undefined ? undefined : this.slots.get(pointer);
        if (saved === undefined)
            return expr;
        if (this.loaded.has(saved))
            return this.module.local.get(saved, b.v128);
        this.loaded.add(saved);
        return this.module.local.tee(saved, expr, b.v128);
    }
}
function packedMaskCount(m, op, values) {
    const [first, second, third, fourth] = values;
    if (op === b.BitmaskVecI32x4) {
        const low = m.i16x8.narrow_i32x4_s(first, second);
        const high = m.i16x8.narrow_i32x4_s(third, fourth);
        return m.i32.popcnt(m.i8x16.bitmask(m.i8x16.narrow_i16x8_s(low, high)));
    }
    const low = m.i8x16.bitmask(m.i8x16.narrow_i16x8_s(first, second));
    const high = m.i8x16.bitmask(m.i8x16.narrow_i16x8_s(third, fourth));
    return m.i32.popcnt(m.i32.or(low, m.i32.shl(high, m.i32.const(16))));
}
function packedReductionSlots(reductions, slot) {
    const packed = new Map();
    for (const tail of reductions) {
        if (tail.mask?.op === b.BitmaskVecI16x8 || tail.mask?.op === b.BitmaskVecI32x4)
            packed.set(tail, Array.from({ length: 4 }, () => slot(b.v128)));
    }
    return packed;
}
function reduceVector(m, replace, tail, value, predicate, populationScratch, flags) {
    if (tail.population) {
        const input = replace.replace(tail.population, [value]);
        const scratch = populationScratch;
        const low = m.i64.popcnt(m.i64x2.extract_lane(m.local.tee(scratch, input, b.v128), 0));
        const high = m.i64.popcnt(m.i64x2.extract_lane(m.local.get(scratch, b.v128), 1));
        return m.local.set(tail.accumulator, m.i32.add(m.local.get(tail.accumulator, b.i32), m.i32.wrap(m.i64.add(low, high))));
    }
    if (flags !== undefined) {
        if (predicate !== undefined)
            return m.local.set(predicate, flags);
        const bits = (tail.mask.op === b.BitmaskVecI8x16 ? m.i8x16 : m.i16x8).bitmask(flags);
        return m.local.set(tail.accumulator, m.i32.add(m.local.get(tail.accumulator, b.i32), m.i32.popcnt(bits)));
    }
    return predicate === undefined
        ? m.local.set(tail.accumulator, replace.replace(tail.value, [value]))
        : m.local.set(predicate, replace.replace(tail.mask.value, [value]));
}
function flushPackedReductions(m, packed) {
    return [...packed].map(([tail, masks]) => m.local.set(tail.accumulator, m.i32.add(m.local.get(tail.accumulator, b.i32), packedMaskCount(m, tail.mask.op, masks.map(mask => m.local.get(mask, b.v128))))));
}
function sumWordLanes(m, words, scratch) {
    const lane = (i) => m.i32x4.extract_lane(i === 0 ? m.local.tee(scratch, words, b.v128) :
        m.local.get(scratch, b.v128), i);
    return m.i32.add(m.i32.add(lane(0), lane(1)), m.i32.add(lane(2), lane(3)));
}
function bytePairSum(tail) {
    const add = binary(tail.value, b.AddVecI32x4);
    if (!add)
        return;
    const readsAccumulator = (expr) => node(expr, b.LocalGetId)?.index === tail.accumulator;
    const widen = node(readsAccumulator(add.left) ? add.right :
        readsAccumulator(add.right) ? add.left : 0, b.UnaryId);
    const signed = widen?.op === b.ExtAddPairwiseSVecI16x8ToI32x4;
    if (!widen || (!signed && widen.op !== b.ExtAddPairwiseUVecI16x8ToI32x4))
        return;
    const halves = node(widen.value, b.UnaryId);
    if (halves?.op !== (signed ? b.ExtAddPairwiseSVecI8x16ToI16x8 : b.ExtAddPairwiseUVecI8x16ToI16x8))
        return;
    const inputs = vectorInputs(halves.value);
    if (inputs?.loads.length === 1 && !inputs.reads.has(tail.accumulator))
        return { input: halves.value, signed };
    return undefined;
}
function stagedStatistics(value, reductions) {
    if (reductions.length !== 2)
        return false;
    const accumulator = reductions.find(tail => b.getExpressionType(tail.value) === b.v128);
    if (!accumulator)
        return false;
    const mask = reductions.find(tail => tail.mask)?.mask?.op;
    if (mask === b.BitmaskVecI16x8)
        return !!binary(value, b.AddSatSVecI16x8) && !!binary(accumulator.value, b.MaxUVecI16x8);
    if (mask === b.BitmaskVecI8x16) {
        const bias = binary(value, b.AddSatUVecI8x16);
        return !!bias && !!binary(bias.left, b.AvgrUVecI8x16) && !!bytePairSum(accumulator);
    }
    const blend = binary(value, b.AddVecF32x4);
    return mask === b.BitmaskVecI32x4 && !!blend && !!binary(blend.left, b.MulVecF32x4) &&
        !!binary(blend.right, b.MulVecF32x4) && !!binary(accumulator.value, b.AddVecF32x4);
}
const integerExtrema = new Set([
    b.MinSVecI8x16, b.MinUVecI8x16, b.MaxSVecI8x16, b.MaxUVecI8x16,
    b.MinSVecI16x8, b.MinUVecI16x8, b.MaxSVecI16x8, b.MaxUVecI16x8,
    b.MinSVecI32x4, b.MinUVecI32x4, b.MaxSVecI32x4, b.MaxUVecI32x4,
]);
function splitExtrema(m, replace, reductions, slot, width) {
    const raw = b;
    const plans = new Map();
    const vector = (index) => m.local.get(index, b.v128);
    if (width > 1)
        for (const tail of reductions) {
            const op = node(tail.value, b.BinaryId);
            if (!op || !integerExtrema.has(op.op))
                continue;
            const [left, right] = [op.left, op.right].map(value => node(value, b.LocalGetId)?.index);
            const input = left === tail.accumulator ? op.right : right === tail.accumulator ? op.left : 0;
            if (!input)
                continue;
            const inputs = vectorInputs(input);
            if (inputs?.loads.length !== 1 || inputs.reads.has(tail.accumulator))
                continue;
            const registers = [tail.accumulator, ...Array.from({ length: width - 1 }, () => slot(b.v128))];
            plans.set(tail, { op: op.op, input, registers });
        }
    const combine = (op, left, right) => raw._BinaryenBinary(m.ptr, op, left, right);
    return {
        seed: () => [...plans].flatMap(([tail, plan]) => plan.registers.slice(1)
            .map(register => m.local.set(register, vector(tail.accumulator)))),
        update(tail, value, lane) {
            const plan = plans.get(tail);
            if (!plan)
                return undefined;
            const register = plan.registers[lane % width];
            return m.local.set(register, combine(plan.op, vector(register), replace.replace(plan.input, [value])));
        },
        finish: () => [...plans].map(([tail, plan]) => m.local.set(tail.accumulator, plan.registers.map(vector).reduce((left, right) => combine(plan.op, left, right)))),
    };
}
function batchWordThreshold(m, tail, plan, sum) {
    const k = (value) => m.i64.const(BigInt.asIntN(64, value));
    const get = () => m.local.get(sum, b.i64);
    const flags = (value, lane) => {
        const word = () => m.i64x2.extract_lane(m.copyExpression(value), lane);
        return m.i64.shr_u(wordThresholdFlags(m, word, plan), m.i64.const(plan.bits - 1));
    };
    return {
        registers: [sum],
        zero: () => m.i64.const(0),
        update(input) {
            return m.local.set(sum, m.i64.add(get(), m.i64.add(flags(input, 0), flags(input, 1))));
        },
        flush() {
            const lowBytes = 0x00ff00ff00ff00ffn;
            const halves = plan.bits === 16 ? get() : m.i64.add(m.i64.and(get(), k(lowBytes)), m.i64.and(m.i64.shr_u(get(), m.i64.const(8)), k(lowBytes)));
            const total = m.i32.wrap(m.i64.shr_u(m.i64.mul(halves, k(0x0001000100010001n)), m.i64.const(48)));
            return m.local.set(tail.accumulator, m.i32.add(m.local.get(tail.accumulator, b.i32), total));
        },
    };
}
function alternateThresholdCounts(m, vector, packed) {
    return {
        registers: [...vector.registers, ...packed.registers],
        zero: register => packed.registers.includes(register) ? m.i64.const(0) : m.v128.const(Array(16).fill(0)),
        update: (value, lane, flags) => lane & 1 ? packed.update(value, lane) : vector.update(value, lane, flags),
        flush: () => m.block(null, [vector.flush(), packed.flush()]),
    };
}
function batchReductions(m, replace, reductions, slot, options) {
    const pending = new Map();
    let scratch;
    let hasSums = false;
    let blocks = 128;
    for (const tail of reductions) {
        const mask = tail.mask;
        if (tail.population) {
            const value = tail.population;
            const bytes = options.bytePopulation;
            const registers = Array.from({ length: bytes ? 4 : 2 }, () => slot(b.v128));
            const save = scratch ??= slot(b.v128);
            if (bytes)
                blocks = 124;
            pending.set(tail, {
                registers,
                update(input, lane) {
                    const register = registers[lane % registers.length];
                    const bits = m.i8x16.popcnt(replace.replace(value, [input]));
                    const prior = m.local.get(register, b.v128);
                    return m.local.set(register, bytes ? m.i8x16.add(prior, bits) :
                        m.i16x8.add(prior, m.i16x8.extadd_pairwise_i8x16_u(bits)));
                },
                flush() {
                    const halves = registers.map(register => {
                        const sum = m.local.get(register, b.v128);
                        return bytes ? m.i16x8.extadd_pairwise_i8x16_u(sum) : sum;
                    }).reduce((left, right) => m.i16x8.add(left, right));
                    const words = m.i32x4.extadd_pairwise_i16x8_u(halves);
                    return m.local.set(tail.accumulator, m.i32.add(m.local.get(tail.accumulator, b.i32), sumWordLanes(m, words, save)));
                },
            });
            continue;
        }
        const halfwords = mask?.op === b.BitmaskVecI16x8;
        if (mask && (mask.op === b.BitmaskVecI8x16 ||
            (halfwords && (options.halfwords || options.halfwordThresholds?.has(tail))))) {
            const register = slot(b.v128);
            const save = scratch ??= slot(b.v128);
            const lanes = halfwords ? m.i16x8 : m.i8x16;
            const fullMask = isLaneMask(mask.value, halfwords ? halfwordComparisons : byteComparisons);
            pending.set(tail, {
                registers: [register],
                update(input, _lane, forwarded) {
                    const flags = forwarded ?? replace.replace(mask.value, [input]);
                    const sum = m.local.get(register, b.v128);
                    return m.local.set(register, fullMask ? lanes.sub(sum, flags) :
                        lanes.add(sum, lanes.shr_u(flags, m.i32.const(halfwords ? 15 : 7))));
                },
                flush() {
                    const sum = m.local.get(register, b.v128);
                    const halves = halfwords ? sum : m.i16x8.extadd_pairwise_i8x16_u(sum);
                    const words = m.i32x4.extadd_pairwise_i16x8_u(halves);
                    return m.local.set(tail.accumulator, m.i32.add(m.local.get(tail.accumulator, b.i32), sumWordLanes(m, words, save)));
                },
            });
            continue;
        }
        const sum = options.sums && bytePairSum(tail);
        if (!sum)
            continue;
        const register = slot(b.v128);
        hasSums = true;
        pending.set(tail, {
            registers: [register],
            update(input) {
                const value = replace.replace(sum.input, [input]);
                const pairs = sum.signed ? m.i16x8.extadd_pairwise_i8x16_s(value) :
                    m.i16x8.extadd_pairwise_i8x16_u(value);
                return m.local.set(register, m.i16x8.add(m.local.get(register, b.v128), pairs));
            },
            flush() {
                const halves = m.local.get(register, b.v128);
                const words = sum.signed ? m.i32x4.extadd_pairwise_i16x8_s(halves) :
                    m.i32x4.extadd_pairwise_i16x8_u(halves);
                return m.local.set(tail.accumulator, m.i32x4.add(m.local.get(tail.accumulator, b.v128), words));
            },
        });
    }
    return { pending, hasSums, blocks };
}
function runBatchedReductions(m, batch, label, remaining, slot, group, width = 4) {
    const c = (value) => m.i32.const(value);
    const count = () => m.local.get(remaining, b.i32);
    const enough = () => m.i32.ge_u(count(), c(width));
    const tail = () => m.i32.and(count(), c(width - 1));
    if (!batch.pending.size)
        return m.if(enough(), group(enough, tail));
    const loop = label + (batch.hasSums ? "-batch-sums" : "-batch-counts");
    const stop = slot(b.i32);
    const updates = [...batch.pending.values()];
    const blocks = batch.blocks & -width;
    return m.if(enough(), m.loop(loop, m.block(null, [
        ...updates.flatMap(({ registers, zero }) => registers.map(register => m.local.set(register, zero?.(register) ?? m.v128.const(Array(16).fill(0))))),
        m.local.set(stop, m.select(m.i32.gt_u(count(), c(blocks)), m.i32.sub(count(), c(blocks)), tail())),
        group(() => m.i32.ne(count(), m.local.get(stop, b.i32)), () => m.local.get(stop, b.i32)),
        ...updates.map(update => update.flush()),
        m.br(loop, enough()),
    ])));
}
export class VectorMapFusion extends ExpressionRewriter {
    rewrites = 0;
    scanRewrites = 0;
    scanSchedule;
    scanTable;
    scanGpBatch;
    scanBanks;
    scanGroupSum;
    scanShortBatch;
    outputSchedule;
    runtimeOutputEngine;
    reductionSchedule = process.env["AS_SIMD_MAP_REDUCTION"] ??
        (targetScheduleEnabled(undefined, true) ? "4" : "0");
    reductionLoads = process.env["AS_SIMD_MAP_REDUCTION_LOADS"];
    countSchedule = process.env["AS_SIMD_MAP_COUNT_SCHEDULE"];
    tuneReductionLoads;
    exactMapInputs;
    exactMapProfile;
    exactMapCursors = process.env["AS_SIMD_EXACT_MAP_CURSORS"];
    composeByteMaps;
    byteMapBatch;
    thresholdSchedule;
    batchByteCounts;
    batchByteSums;
    packCounts;
    extraReductions;
    populationCounts;
    compactPopulation;
    bytePopulation;
    shortPopulation = process.env["AS_SIMD_MAP_SHORT_POPCOUNT"] === "1";
    extremaWidth;
    forwardExtremaWidth;
    temporaryReadCounts;
    runFunction(func) {
        this.temporaryReadCounts = undefined;
        super.runFunction(func);
    }
    closeTemporaries = (definitions, reads) => {
        if (!this.temporaryReadCounts) {
            this.temporaryReadCounts = new LocalReadCounts(this.module);
            this.temporaryReadCounts.scan(this.currentFunction);
        }
        const { complete, counts } = this.temporaryReadCounts;
        return complete && [...definitions].every(index => (counts.get(index) ?? 0) === (reads.get(index) ?? 0));
    };
    forwardSchedule;
    forwardAliases;
    forwardReduction;
    tunedForwardReduction;
    forwardWords;
    packedForward = process.env["AS_SIMD_MAP_PACKED_FORWARD"] !== "0";
    packedVectorControl = process.env["AS_SIMD_MAP_PACKED_FORWARD"] === "simd";
    packedReduction = process.env["AS_SIMD_MAP_PACKED_REDUCTION"] !== "0";
    packedMeter = process.env["AS_SIMD_MAP_PACKED_METER"];
    forwardWordLayout;
    tuneForwardWords;
    forwardWindow;
    commonPrefix;
    stagePortableChains;
    fusePrefixSuffix;
    constructor(module, speedBuild = false) {
        super(module);
        const engine = process.env["AS_SIMD_ENGINE"];
        const target = simdTarget();
        const knownEngine = engine === "v8" || engine === "jsc" || engine === "wago";
        const commonPrefixSetting = process.env["AS_SIMD_MAP_COMMON_PREFIX"];
        let tunedPrefix;
        if (knownEngine && (target === "arm64" || target === "x64")) {
            tunedPrefix = engine === "wago" || (target === "x64" && engine === "jsc") ? "grouped" : "ordered";
        }
        else if (engine === undefined && (target === undefined || target === "portable")) {
            tunedPrefix = "grouped";
        }
        this.stagePortableChains = commonPrefixSetting === undefined && engine === undefined &&
            (target === undefined || target === "portable");
        const suffixSetting = process.env["AS_SIMD_MAP_PREFIX_SUFFIX"];
        this.fusePrefixSuffix = suffixSetting === "1" || suffixSetting === undefined && this.stagePortableChains;
        const commonPrefix = commonPrefixSetting ?? tunedPrefix;
        if (speedBuild && (commonPrefix === "ordered" || commonPrefix === "grouped" ||
            commonPrefix === "indexed" || commonPrefix === "staged" || commonPrefix === "staged-carry")) {
            this.commonPrefix = commonPrefix;
        }
        const defaultByteMap = target === "x64" && knownEngine ? engine === "wago" ? "shuffle" : "swizzle" :
            target === "arm64" && (engine === "jsc" || engine === "wago") ? "swizzle" : undefined;
        this.composeByteMaps = process.env["AS_SIMD_MAP_BYTE_PERMUTATIONS"] ?? (speedBuild ? defaultByteMap : undefined);
        this.byteMapBatch = speedBuild ? process.env["AS_SIMD_MAP_BYTE_BATCH"] : undefined;
        const fanout = process.env["AS_SIMD_MAP_WINDOW_FANOUT"];
        const measuredFanout = fanout === undefined && knownEngine && (target === "arm64" || target === "x64");
        const x64Fanout = target === "x64" && (measuredFanout || fanout === "1");
        const windowSetting = process.env["AS_SIMD_MAP_FORWARD_WINDOW"];
        const selectedWindow = (target === "arm64" && knownEngine || x64Fanout) ? "register8-large" : "";
        const window = /^(register|memory)([1248])(-large)?$/.exec(windowSetting ?? selectedWindow);
        if (speedBuild && window) {
            const width = Number(window[2]);
            this.forwardWindow = { width, registers: window[1] === "register", minBlocks: window[3] ? 256 : width + 1,
                consumerLimit: fanout === "1" ? 3 : measuredFanout ? 2 : 1, requireFanout: x64Fanout && windowSetting === undefined };
        }
        const wagoArmSpeed = speedBuild && target === "arm64" && engine === "wago";
        this.tuneReductionLoads = wagoArmSpeed;
        const exactMapInputs = process.env["AS_SIMD_MAP_EXACT_INPUTS"];
        this.exactMapInputs = speedBuild && exactMapInputs === "1";
        if (speedBuild && exactMapInputs === undefined)
            this.exactMapProfile = exactMapSchedule(target, engine);
        this.bytePopulation = (process.env["AS_SIMD_MAP_BYTE_POPCOUNT"] ?? (wagoArmSpeed ? "1" : "0")) === "1";
        const tunedPopulation = speedBuild && (target === "arm64" || target === "x64") && knownEngine;
        this.populationCounts = (process.env["AS_SIMD_MAP_BIT_COUNTS"] ?? (tunedPopulation ? "1" : "0")) === "1";
        this.compactPopulation = tunedPopulation && target === "x64" && engine !== "wago" &&
            process.env["AS_SIMD_MAP_REDUCTION"] === undefined;
        const statisticsPreset = target === "arm64" ? speedBuild && knownEngine ? "batch-sum" : "pack" : "1";
        this.thresholdSchedule = process.env["AS_SIMD_MAP_SATURATED_THRESHOLD"] ??
            (target === "arm64" && speedBuild && knownEngine ? "rails" : undefined);
        const statistics = process.env["AS_SIMD_MAP_EXTRA_REDUCTIONS"] ?? statisticsPreset;
        const extrema = process.env["AS_SIMD_MAP_SPLIT_EXTREMA"];
        this.extremaWidth = extrema === "2" || extrema === "4" ? Number(extrema) : 1;
        this.batchByteSums = statistics === "batch-sum";
        this.batchByteCounts = statistics === "batch" || this.batchByteSums;
        this.packCounts = statistics === "pack" || this.batchByteCounts;
        this.extraReductions = this.packCounts || statistics === "1";
        const forward = process.env["AS_SIMD_MAP_FORWARD"];
        const aliases = process.env["AS_SIMD_MAP_FORWARD_ALIASES"];
        const join = process.env["AS_SIMD_MAP_FORWARD_JOIN"];
        const reduction = process.env["AS_SIMD_MAP_FORWARD_REDUCE"];
        const forwardWordsSetting = process.env["AS_SIMD_MAP_FORWARD_WORDS"];
        const layout = /^(stagger|index|flat|pack|indexpack|flatpack)([248])$/.exec(forwardWordsSetting ?? "");
        const forwardWords = Number(layout?.[2] ?? forwardWordsSetting);
        this.tuneForwardWords = speedBuild && target === "arm64" && knownEngine &&
            forward === undefined && forwardWordsSetting === undefined;
        this.forwardWordLayout = this.tuneForwardWords && engine === "wago" ? "indexpack" : layout?.[1];
        this.forwardWords = this.tuneForwardWords ? engine === "v8" ? 4 : 8 :
            speedBuild && [1, 2, 4, 8].includes(forwardWords) ? forwardWords : 0;
        const nativeBuild = forward === undefined && speedBuild && (target === "arm64" || target === "x64");
        const nativeForward = nativeBuild && knownEngine;
        const armForward = nativeForward && target === "arm64";
        const armOrdinary = armForward && engine !== "jsc";
        const x64Ordinary = nativeForward && target === "x64" && (engine === "v8" || engine === "jsc");
        const adaptiveFour = nativeForward && (join === "adaptive" || (join === undefined && armForward));
        const tunedJoin = nativeForward && (join === undefined || join === "1" || join === "4" || adaptiveFour);
        this.tunedForwardReduction = nativeBuild && (knownEngine || engine === undefined) && reduction === undefined;
        this.forwardReduction = reduction === "1" || reduction === "pack" || reduction === "batch-sum" ? reduction :
            this.tunedForwardReduction ? (target === "arm64" ? knownEngine ? "batch-sum" : "pack" : "1") : undefined;
        this.forwardExtremaWidth = extrema === undefined && this.tunedForwardReduction &&
            target === "arm64" && engine === "wago" ? 2 : this.extremaWidth;
        if (forward === "1" || forward === "grouped" || forward === "staged") {
            this.forwardSchedule = {
                mode: forward === "staged" ? "forward-staged" : forward === "grouped" ? "forward-group" : "forward",
                limit: 4, joinLimit: join === "1" || join === "4" ? 4 : 0, ordinary: "always",
            };
        }
        else if (armOrdinary || x64Ordinary || tunedJoin || this.tunedForwardReduction) {
            this.forwardSchedule = {
                mode: "forward-group", limit: 2, joinLimit: tunedJoin ? join === "4" || adaptiveFour ? 4 : 3 : 0,
                fourClosedOnly: true,
                adaptiveFour,
                interleaveJoin: target === "x64" && engine === "wago",
                aliasOrdinary: x64Ordinary && aliases === undefined,
                ordinary: x64Ordinary || (armForward && engine === "wago") ? "always" :
                    armOrdinary ? "shared-input" : "never",
            };
        }
        if (aliases === "1")
            this.forwardAliases = "always";
        else if (aliases === undefined && armOrdinary)
            this.forwardAliases = "shared-input";
        let schedule;
        if (speedBuild && (target === "x64" || target === "arm64") && knownEngine)
            schedule = engine === "jsc" ? "batch-shared" : "batch";
        const requestedScan = process.env["AS_SIMD_SCAN_FUSION"];
        this.scanSchedule = requestedScan ?? schedule;
        this.scanTable = this.scanSchedule === "batch-table" || this.scanSchedule === "batch-table-mixed";
        if (this.scanSchedule === "batch-gp")
            this.scanGpBatch = "all";
        else if (requestedScan === undefined && speedBuild && target === "arm64" &&
            (engine === "v8" || engine === "jsc"))
            this.scanGpBatch = "continuation";
        const scanBanks = Number(process.env["AS_SIMD_SCAN_BANKS"]);
        this.scanBanks = scanBanks === 2 || scanBanks === 4 ? scanBanks : 1;
        const groupSum = Number(process.env["AS_SIMD_SCAN_GROUP_SUM"]);
        this.scanGroupSum = groupSum === 2 || groupSum === 4 ? groupSum : 1;
        const shortBatch = speedBuild && (requestedScan === undefined || this.scanGpBatch) && target === "arm64" &&
            (engine === "v8" || engine === "jsc");
        this.scanShortBatch = (process.env["AS_SIMD_SCAN_SHORT_BATCH"] ?? (shortBatch ? "1" : "0")) === "1";
        const outputSetting = process.env["AS_SIMD_MAP_OUTPUTS"];
        const tuneOutputs = outputSetting === undefined && speedBuild && knownEngine;
        if (tuneOutputs && target === "x64") {
            this.outputSchedule = { choice: "4", minBlocks: 64, limit: 2,
                wordMultiply: engine === "jsc" ? "words" : undefined,
                x64WordPipeline: process.env["AS_SIMD_MAP_WORD_PIPELINE"] === "0" ? undefined :
                    engine === "wago" ? "words-pipeline-index" : "words-pipeline-vector" };
        }
        else if (tuneOutputs && target === "arm64") {
            this.outputSchedule = { choice: undefined, minBlocks: 64, limit: 2,
                wordMultiply: engine === "v8" ? "word-gather" : undefined,
                wordChain: engine === "wago" ? "words-pipeline-index" : "word-extract" };
            if (knownEngine && process.env["AS_SIMD_MAP_RUNTIME_INPUTS"] !== "0" &&
                process.env["AS_SIMD_MAP_ROTATES"] !== "0")
                this.runtimeOutputEngine = engine;
        }
        else {
            this.outputSchedule = { choice: outputSetting, minBlocks: 4, limit: 4 };
        }
    }
    rewrite(expr, maximumJoin) {
        const block = node(expr, b.BlockId);
        if (!block || block.children.length < 4)
            return expr;
        const { children } = block;
        const merged = [];
        const { choice, limit, wordMultiply, wordChain, x64WordPipeline } = this.outputSchedule;
        const automaticWords = wordMultiply || wordChain || x64WordPipeline;
        const close = automaticWords || (choice && wordOutputSchedules.has(choice)) ? this.closeTemporaries : undefined;
        for (let i = 0; i < children.length; ++i) {
            const prefix = this.commonPrefix && i + 3 < children.length ? this.fuseCommonPrefix(children, i, this.commonPrefix) : undefined;
            if (prefix) {
                merged.push(prefix.expression);
                this.rewrites++;
                i = prefix.end - 1;
                continue;
            }
            const first = mapLoop(children[i], children[i + 1], close);
            if (this.forwardWindow && first && !first.temporaries.size && i + 3 < children.length) {
                const consumers = [];
                const limit = this.forwardWindow.consumerLimit;
                for (let j = i + 2; consumers.length < limit && j + 1 < children.length; j += 2) {
                    const next = mapLoop(children[j], children[j + 1], undefined, false, 15);
                    if (!next || next.dst === first.dst || next.blocks !== first.blocks ||
                        !next.loads.length || next.sources.some(src => src !== first.dst) ||
                        !invariantBases([first, ...consumers, next]))
                        break;
                    consumers.push(next);
                }
                if ((!this.forwardWindow.requireFanout || consumers.length > 1) &&
                    consumers.some(stage => stage.loads.some(load => load.offset))) {
                    const end = i + 2 * (consumers.length + 1);
                    merged.push(this.fuseWindow(first, consumers, children.slice(i, end), this.forwardWindow));
                    this.rewrites++;
                    i = end - 1;
                    continue;
                }
            }
            const runtime = this.runtimeOutputEngine && i + 3 < children.length
                ? this.runtimeOutputs(children, i, this.runtimeOutputEngine, first) : undefined;
            if (runtime) {
                merged.push(this.fuseOutputs(runtime.outputs, children.slice(i, i + 4), runtime.schedule));
                this.rewrites++;
                i += 3;
                continue;
            }
            if (this.forwardWords && i + 3 < children.length) {
                const producer = first ?? mapLoop(children[i], children[i + 1], this.closeTemporaries, true) ??
                    (this.packedForward ? mapLoop(children[i], children[i + 1], this.closeTemporaries, false, 48, true) : undefined);
                if (producer && !sharedWordMap(producer.value, true) &&
                    (!this.tuneForwardWords || producer.packedInput || producer.sources.length <= 2)) {
                    const outputs = outputMaps(children, i, producer, 2, { exactAliases: false, joinLimit: 0 }, this.closeTemporaries, true);
                    const consumer = outputs[1];
                    if (consumer && wordMultiplyCount(consumer.value) >= 2 && sharedWordMap(consumer.value, true) &&
                        consumer.sources.every(src => src === producer.dst || !producer.packedInput && producer.sources.includes(src))) {
                        const narrow = binary(producer.value, b.NarrowSVecI32x4ToVecI16x8);
                        const width = this.tuneForwardWords && process.env["AS_SIMD_ENGINE"] === "jsc" && (narrow || producer.packedInput)
                            ? 4 : this.forwardWords;
                        const reductions = producer.packedInput && this.packedReduction && this.packedMeter !== "0"
                            ? this.followingReductions(children, i + 4, outputs, producer.dst) : [];
                        const end = i + 4 + 3 * reductions.length;
                        merged.push(this.fuseOutputs(outputs, children.slice(i, end), "forward-words" + width, false, reductions));
                        this.rewrites++;
                        i = end - 1;
                        continue;
                    }
                }
            }
            if (this.packedReduction && !first && i + 4 < children.length &&
                (this.reductionSchedule === "1" || this.reductionSchedule === "4") &&
                node(children[i + 2], b.LocalSetId)) {
                const producer = mapLoop(children[i], children[i + 1], undefined, false, 48, true);
                if (producer) {
                    const reductions = this.followingReductions(children, i + 2, [producer]);
                    if (reductions.length) {
                        const end = i + 2 + 3 * reductions.length;
                        merged.push(this.fuse([producer], children.slice(i, end), reductions));
                        this.rewrites++;
                        i = end - 1;
                        continue;
                    }
                }
            }
            if (!first || !invariantBases([first])) {
                if (this.scanSchedule === "1" || this.scanSchedule === "mixed" ||
                    this.scanSchedule === "batch" || this.scanSchedule === "batch-shared" || this.scanTable || this.scanGpBatch) {
                    const scans = scanGroup(children, i);
                    if (scans.length > 1) {
                        merged.push(this.fuseScans(scans));
                        this.scanRewrites++;
                        i += scans.length * 2 - 1;
                        continue;
                    }
                }
                merged.push(children[i]);
                continue;
            }
            const stages = [first];
            for (let j = i + 2; !first.temporaries.size && j + 1 < children.length; j += 2) {
                const stage = mapLoop(children[j], children[j + 1], this.closeTemporaries);
                if (!stage || stage.blocks !== first.blocks || stage.dst !== first.dst ||
                    !stage.dstReads ||
                    !invariantBases([...stages, stage]))
                    break;
                stages.push(stage);
            }
            const mappedEnd = i + stages.length * 2;
            const reductions = first.temporaries.size ? [] : this.followingReductions(children, mappedEnd, stages);
            const end = mappedEnd + 3 * reductions.length;
            if (stages.length === 1 && !reductions.length) {
                if (this.forwardSchedule && !first.temporaries.size) {
                    const { mode, limit, joinLimit, fourClosedOnly, adaptiveFour, interleaveJoin, aliasOrdinary, ordinary } = this.forwardSchedule;
                    const next = ordinary === "shared-input" || this.forwardAliases === "shared-input"
                        ? mapLoop(children[i + 2], children[i + 3]) : undefined;
                    const sharedInput = next?.sources.some(src => src !== first.dst && first.sources.includes(src)) ?? false;
                    const exactAliases = this.forwardAliases === "always" || (this.forwardAliases === "shared-input" && sharedInput);
                    const outputs = outputMaps(children, i, first, limit, {
                        exactAliases, joinLimit: Math.min(joinLimit, maximumJoin ?? joinLimit), fourClosedOnly,
                    });
                    if (outputs.length > 1) {
                        const outputEnd = i + outputs.length * 2;
                        let tail = this.forwardReduction
                            ? this.followingReductions(children, outputEnd, outputs) : [];
                        if (this.tunedForwardReduction && !this.forwardedStatistics(outputs, tail))
                            tail = [];
                        const joined = outputs.length > limit;
                        if (joined || tail.length || ordinary === "always" || (ordinary === "shared-input" && sharedInput)) {
                            const forwardEnd = outputEnd + 3 * tail.length;
                            const schedule = joined && interleaveJoin ? "forward" :
                                mode === "forward-staged" && (outputs.length < 3 || tail.length) ? "forward-group" : mode;
                            const allowAliases = exactAliases || (aliasOrdinary === true && !joined && !tail.length);
                            const original = children.slice(i, forwardEnd);
                            const adaptive = adaptiveFour && outputs.length === 4;
                            const fallback = adaptive ? [this.rewrite(this.module.block(null, original), 3)] : original;
                            merged.push(this.fuseOutputs(outputs, fallback, schedule, allowAliases, tail, adaptive));
                            this.rewrites++;
                            i = forwardEnd - 1;
                            continue;
                        }
                    }
                }
                if (automaticWords || (choice !== undefined && outputSchedules.has(choice))) {
                    const outputs = outputMaps(children, i, first, limit, undefined, close);
                    if (outputs.length > 1) {
                        const selected = automaticWords ? this.selectWordSchedule(outputs) ?? choice : choice;
                        if (selected && (!outputs.some(stage => stage.temporaries.size) || wordOutputSchedules.has(selected))) {
                            merged.push(this.fuseOutputs(outputs, children.slice(i, i + outputs.length * 2), selected));
                            this.rewrites++;
                            i += outputs.length * 2 - 1;
                            continue;
                        }
                    }
                }
                merged.push(children[i]);
                continue;
            }
            merged.push(this.fuse(stages, children.slice(i, end), reductions));
            this.rewrites++;
            i = end - 1;
        }
        return merged.length === children.length ? expr : this.module.block(block.name, merged, block.type);
    }
    fuseCommonPrefix(children, start, schedule) {
        const readStage = (index) => {
            const direct = mapLoop(children[index], children[index + 1]);
            if (direct)
                return { stage: direct, end: index + 2 };
            const zero = node(children[index + 1], b.LocalSetId);
            if (!zero || zero.isTee || !constant(zero.value, 0))
                return;
            const stage = mapLoop(children[index], children[index + 2]);
            if (stage?.offset === zero.index)
                return { stage, end: index + 3 };
            return undefined;
        };
        const first = readStage(start);
        if (!first)
            return;
        const stages = [first.stage];
        let end = first.end;
        while (stages.length < 4) {
            const next = readStage(end);
            if (!next || first.stage.dst !== next.stage.dst || !next.stage.dstReads ||
                !invariantBases([...stages, next.stage]))
                break;
            stages.push(next.stage);
            end = next.end;
        }
        if (stages.every(stage => stage.blocks === first.stage.blocks))
            return;
        const selected = schedule === "grouped" && stages.length > 2 && this.stagePortableChains ? "staged" : schedule;
        return {
            expression: this.fuseGuarded(stages, children.slice(start, end), [], [], undefined, selected),
            end,
        };
    }
    fuseWindow(first, consumers, original, { width, registers, minBlocks }) {
        const m = this.module;
        const api = b;
        const slot = (type) => api._BinaryenFunctionAddVar(this.currentFunction, type);
        const outputs = consumers.map(stage => stage.dst);
        const bases = [...new Set([...first.sources, first.dst, ...outputs])];
        const cursors = new Map(bases.map(base => [base, slot(b.i32)]));
        const remaining = slot(b.i32);
        const vectors = registers ? [slot(b.v128), slot(b.v128)] : [];
        const span = slot(b.i64), limit = slot(b.i64);
        const c = (n) => m.i32.const(n);
        const get = (n) => m.local.get(n, b.i32);
        const wide = (n) => m.i64.extend_u(get(n));
        const addr = (n) => get(cursors.get(n));
        const vec = (n) => m.local.get(n, b.v128);
        const halo = Math.max(...consumers.flatMap(stage => stage.loads.map(load => load.offset)));
        const end = (n, extra = 0) => {
            const last = m.i64.add(wide(n), m.local.get(span, b.i64));
            return extra ? m.i64.add(last, m.i64.const(extra)) : last;
        };
        const disjoint = (a, d, extra = 0) => m.i32.or(m.i64.le_u(end(a, extra), wide(d)), m.i64.le_u(end(d), wide(a)));
        const checks = bases.map(base => m.i64.le_u(end(base, base === first.dst ? halo : 0), m.local.get(limit, b.i64)));
        for (const [i, dst] of outputs.entries()) {
            checks.push(disjoint(first.dst, dst, halo));
            for (const prior of outputs.slice(0, i))
                checks.push(disjoint(prior, dst));
        }
        for (const src of new Set(first.sources)) {
            if (src !== first.dst) {
                checks.push(m.i32.or(m.i32.eq(get(first.dst), get(src)), disjoint(first.dst, src)));
                for (const dst of outputs)
                    checks.push(disjoint(src, dst));
            }
        }
        const guard = m.if(m.i32.ge_u(get(first.blocks), c(minBlocks)), m.block(null, [
            m.local.set(span, m.i64.shl(wide(first.blocks), m.i64.const(4))),
            m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
            checks.reduce((a, d) => m.i32.and(a, d)),
        ], b.i32), c(0));
        const substitute = new SubstituteLoad(m);
        const produce = (offset, value) => {
            const x = substitute.replace(first.value, first.sources.map(src => m.v128.load(offset, 1, addr(src))));
            return m.v128.store(offset, 1, addr(first.dst), value === undefined ? x : m.local.tee(value, x, b.v128));
        };
        const consume = (stage, position, input) => m.v128.store(position, 1, addr(stage.dst), substitute.replace(stage.value, stage.loads.map(load => input(load.offset))));
        const memory = (position) => (offset) => m.v128.load(position + offset, 1, addr(first.dst));
        const uses = new Map();
        if (registers && consumers.length > 1) {
            for (const { loads } of consumers)
                for (const { offset } of loads)
                    if (offset)
                        uses.set(offset, (uses.get(offset) ?? 0) + 1);
        }
        const shared = new Map([...uses].filter(([, count]) => count > 1).map(([offset]) => [offset, slot(b.v128)]));
        const step = (i) => {
            const offset = 16 * i;
            const [current, lookahead] = i & 1 ? [vectors[1], vectors[0]] : vectors;
            const shift = (by) => by ? m.i8x16.shuffle(vec(current), vec(lookahead), Array.from({ length: 16 }, (_, j) => j + by)) : vec(current);
            const input = registers ? (by) => shared.has(by) ? vec(shared.get(by)) : shift(by) : memory(offset);
            return [
                produce(offset + 16, lookahead),
                ...[...shared].map(([by, saved]) => m.local.set(saved, shift(by))),
                ...consumers.map(stage => consume(stage, offset, input)),
            ];
        };
        const run = (group) => {
            const label = first.label + "-as-simd-forward-window-" +
                (consumers.length > 1 ? "outputs-" : "") + group;
            return m.loop(label, m.if(m.i32.ge_u(get(remaining), c(group)), m.block(null, [
                ...Array.from({ length: group }, (_, i) => step(i)).flat(),
                ...(registers && group === 1 ? [m.local.set(vectors[0], vec(vectors[1]))] : []),
                ...[...cursors.values()].map(cursor => m.local.set(cursor, m.i32.add(get(cursor), c(group * 16)))),
                m.local.set(remaining, m.i32.sub(get(remaining), c(group))),
                m.br(label),
            ])));
        };
        const { indices, offsets } = loopLocals([first, ...consumers]);
        return m.if(guard, m.block(null, [
            ...[...cursors].map(([base, cursor]) => m.local.set(cursor, get(base))),
            m.local.set(remaining, m.i32.sub(get(first.blocks), c(1))),
            produce(0, vectors[0]),
            ...(width > 1 ? [run(width)] : []),
            run(1),
            ...consumers.map(stage => consume(stage, 0, memory(0))),
            ...[...indices].map(index => m.local.set(index, get(first.blocks))),
            ...[...offsets].map(offset => m.local.set(offset, m.i32.shl(m.i32.sub(get(first.blocks), c(1)), c(4)))),
        ]), m.block(null, original));
    }
    runtimeOutputs(children, start, engine, first = mapLoop(children[start], children[start + 1], undefined, true)) {
        if (!first || first.temporaries.size || sharedWordMap(first.value, true))
            return;
        const outputs = outputMaps(children, start, first, 2, undefined, this.closeTemporaries, true);
        const hash = outputs[1];
        if (!hash?.variableRotate || !sharedWordMap(hash.value, true) ||
            wordMultiplyCount(hash.value) < 2 || !hash.sources.every(src => first.sources.includes(src)))
            return;
        const width = process.env["AS_SIMD_MAP_RUNTIME_STAGGER"];
        const stagger = width === "2" || width === "4" ? "words-pipeline-stagger" + width : undefined;
        const stores = width === "stores" || width === "stores-first" || width === "stores-cursors" ||
            width === "stores-preload";
        if (hash.sources.length === 1 && first.sources.every(src => src === hash.sources[0])) {
            if (stagger)
                return { outputs, schedule: stagger };
            const defaultPreview = width === undefined || stores || width === "prior-stores";
            if (defaultPreview && engine === "v8" && binary(first.value, b.MulVecF32x4))
                return { outputs, schedule: "words-pipeline-stagger4" };
            const schedule = engine === "jsc" ? "words-pipeline-shared-first" :
                engine === "wago" ? "words-pipeline-vector2" : "word-gather";
            return { outputs, schedule };
        }
        const seed = vectorSeed(hash.value, hash.sources, new Set(first.sources));
        if (seed?.count === hash.sources.length)
            return { outputs, schedule: stores ? "words-pipeline-" + width : stagger ?? "words-pipeline-vector" };
        return undefined;
    }
    selectWordSchedule(outputs) {
        const { wordMultiply, wordChain, x64WordPipeline } = this.outputSchedule;
        const vectorSources = new Set();
        const wordStages = [];
        for (const stage of outputs) {
            if (sharedWordMap(stage.value, true))
                wordStages.push(stage);
            else
                for (const src of stage.sources)
                    vectorSources.add(src);
        }
        if (!vectorSources.size || !wordStages.length)
            return;
        const multiplied = wordStages.map(stage => wordMultiplyCount(stage.value));
        if (x64WordPipeline && wordStages.length === 1) {
            const stage = wordStages[0];
            const sources = new Set(stage.sources);
            if (stage.temporaries.size && multiplied[0] >= 2 && sources.size === stage.sources.length &&
                (sources.size === 2 || sources.size === 3) &&
                stage.sources.every(src => vectorSources.has(src))) {
                const seed = vectorSeed(stage.value, stage.sources, vectorSources);
                if (seed && (x64WordPipeline === "words-pipeline-vector" || seed.count === sources.size))
                    return x64WordPipeline;
            }
        }
        if (wordMultiply && multiplied.some(count => count > 0) &&
            (wordMultiply !== "word-gather" || new Set(outputs.flatMap(stage => stage.sources)).size === 1))
            return wordMultiply;
        if (wordChain && wordStages.every(stage => stage.sources.every(src => vectorSources.has(src))) &&
            wordStages.some((stage, i) => stage.temporaries.size && multiplied[i] >= 2)) {
            if (wordStages.some((stage, i) => {
                if (!stage.temporaries.size || multiplied[i] < 2)
                    return false;
                const seed = vectorSeed(stage.value, stage.sources, vectorSources);
                return seed && (wordChain === "word-extract" ||
                    (new Set(stage.sources).size === 3 && seed.count === stage.sources.length));
            }))
                return "words-pipeline-vector";
            return wordChain;
        }
        return undefined;
    }
    forwardedStatistics(outputs, reductions) {
        if (outputs.length !== 2 || reductions.length !== 2)
            return false;
        const [summary, count] = reductions;
        return summary.mask === undefined && count.mask?.op === b.BitmaskVecI16x8 &&
            summary.source === outputs[1].dst && count.source === summary.source;
    }
    followingReductions(children, start, stages, onlySource) {
        const reductions = [];
        if (this.reductionSchedule !== "1" && this.reductionSchedule !== "4")
            return reductions;
        const limit = this.extraReductions ? 4 : 1;
        const outputs = new Set(stages.map(stage => stage.dst));
        for (let i = start; reductions.length < limit && i + 2 < children.length; i += 3) {
            const tail = reductionLoop(children[i], children[i + 1], children[i + 2], this.extraReductions, this.populationCounts ? this.closeTemporaries : undefined);
            if (!tail || !outputs.has(tail.source) || (onlySource !== undefined && tail.source !== onlySource) ||
                tail.blocks !== stages[0].blocks || stages.some(stage => stage.reads.has(tail.accumulator) || stage.temporaries.has(tail.accumulator)) ||
                reductions.some(other => other.reads.has(tail.accumulator) || tail.reads.has(other.accumulator)) ||
                !invariantBases(stages, [...reductions, tail]))
                break;
            reductions.push(tail);
        }
        return reductions;
    }
    fuseOutputs(stages, original, schedule, exactAliases = false, reductions = [], adaptive = false) {
        const m = this.module;
        const { blocks, label } = stages[0];
        const { indices, offsets } = loopLocals([...stages, ...reductions]);
        const api = b;
        const slot = (type) => api._BinaryenFunctionAddVar(this.currentFunction, type);
        const stagedForward = schedule === "forward-staged";
        const groupForward = schedule === "forward-group" || stagedForward;
        const forwardWidth = schedule.startsWith("forward-words") ? Number(schedule.slice("forward-words".length)) : 0;
        const forwardWords = forwardWidth > 0;
        const packedInput = forwardWords ? stages[0].packedInput : undefined;
        const wordLayout = forwardWords ? this.forwardWordLayout ?? "" : "";
        const flatWordAddresses = wordLayout.startsWith("flat");
        const packedWordOutputs = wordLayout.endsWith("pack");
        const forward = schedule === "forward" || groupForward || forwardWords;
        const outputs = stages.map(stage => stage.dst);
        const inputs = [...new Set([...stages.flatMap(stage => stage.sources), ...reductions.map(tail => tail.source)])];
        const lastReads = new Map();
        if (exactAliases) {
            const written = new Set();
            for (const [i, stage] of stages.entries()) {
                for (const src of stage.sources)
                    if (!written.has(src))
                        lastReads.set(src, i);
                written.add(stage.dst);
            }
        }
        const sources = exactAliases ? [...lastReads.keys()] : forward ? inputs.filter(ptr => !outputs.includes(ptr)) : inputs;
        const addresses = [...new Set([...sources, ...outputs])];
        const staggerPipeline = schedule === "words-pipeline-stagger2" || schedule === "words-pipeline-stagger4";
        const perBlockStores = schedule.startsWith("words-pipeline-stores");
        const hashFirst = schedule === "words-pipeline-stores";
        const preloadGroup = schedule === "words-pipeline-stores-preload";
        const shortVectorPipeline = schedule === "words-pipeline-vector2" || schedule === "words-pipeline-stagger2";
        const vectorWordInputs = schedule === "words-pipeline-vector" || shortVectorPipeline || staggerPipeline || perBlockStores;
        const sharedFirst = schedule === "words-pipeline-shared-first";
        const sharedPipeline = schedule === "words-pipeline-shared" || sharedFirst;
        const loadGroupEarly = sharedPipeline || preloadGroup;
        const captureInputs = loadGroupEarly || staggerPipeline;
        const indexed = flatWordAddresses || wordLayout.startsWith("index") ||
            schedule === "words-index" || schedule === "words-pipeline-index" ||
            (vectorWordInputs && schedule !== "words-pipeline-stores-cursors") || sharedPipeline;
        const offset = indexed ? slot(b.i32) : undefined;
        const cursors = new Map(indexed ? [] : addresses.map(ptr => [ptr, slot(b.i32)]));
        const vectors = new Map(inputs.map(src => [src, slot(b.v128)]));
        const remaining = slot(b.i32), span = slot(b.i64), capacity = slot(b.i64);
        const get = (n) => m.local.get(n, b.i32);
        const c = (n) => m.i32.const(n);
        const inputShift = (ptr) => ptr === packedInput?.source ? packedInput.shift - 4 : 0;
        const indexedAddress = (ptr, delta) => {
            const shift = inputShift(ptr);
            return m.i32.add(get(ptr), shift ? m.i32.shl(delta, c(shift)) : delta);
        };
        const cursor = (n) => offset === undefined ? get(cursors.get(n)) : indexedAddress(n, get(offset));
        const vector = (n) => m.local.get(vectors.get(n), b.v128);
        const extend = (n) => m.i64.extend_u(get(n));
        const end = (n) => {
            const bytes = m.local.get(span, b.i64);
            const shift = inputShift(n);
            return m.i64.add(extend(n), shift ? m.i64.shl(bytes, m.i64.const(shift)) : bytes);
        };
        const disjoint = (a, d) => m.i32.or(m.i64.le_u(end(a), extend(d)), m.i64.le_u(end(d), extend(a)));
        const checks = addresses.map(ptr => m.i64.le_u(end(ptr), m.local.get(capacity, b.i64)));
        for (let i = 0; i < outputs.length; i++) {
            for (const src of sources) {
                const dst = outputs[i];
                if (src === dst)
                    continue;
                const apart = disjoint(dst, src);
                checks.push(exactAliases && lastReads.get(src) <= i ?
                    m.i32.or(m.i32.eq(get(dst), get(src)), apart) : apart);
            }
            for (const other of outputs.slice(0, i))
                checks.push(disjoint(outputs[i], other));
        }
        const replace = new SubstituteLoad(m);
        const populationScratch = reductions.some(tail => tail.population) ? slot(b.v128) : undefined;
        const wordSlot = () => slot(b.i64);
        const batch = batchReductions(m, replace, (groupForward || forwardWords) && this.forwardReduction === "batch-sum" ? reductions : [], slot, { halfwords: true, sums: true });
        const extrema = splitExtrema(m, replace, groupForward || forwardWords ? reductions : [], slot, this.forwardExtremaWidth);
        const packReductions = groupForward && (this.forwardReduction === "pack" || this.forwardReduction === "batch-sum");
        const packed = packedReductionSlots(packReductions ? reductions.filter(tail => !batch.pending.has(tail)) : [], slot);
        const gatherWords = schedule === "word-gather";
        const pipelineWords = schedule === "words-pipeline2" || schedule === "words-pipeline4" ||
            schedule === "words-pipeline-index" || vectorWordInputs || sharedPipeline;
        const arithmetic = wordOutputSchedules.has(schedule);
        const tunedRotates = simdTarget() === "arm64" && (process.env["AS_SIMD_ENGINE"] === "wago" ||
            (this.runtimeOutputEngine !== undefined && stages.some(stage => stage.variableRotate)));
        const lowerRotates = (process.env["AS_SIMD_MAP_ROTATES"] ?? (tunedRotates || forwardWords ? "1" : "0")) === "1";
        const rawWords = schedule === "mixed" || schedule === "words" || schedule === "words2" ||
            indexed || pipelineWords;
        const packWords = schedule === "word-pack";
        const eligible = stages.map(stage => sharedWordMap(stage.value, arithmetic));
        const useWords = (arithmetic || rawWords || schedule === "extract") && eligible.includes(false);
        const scratch = stages.map((stage, i) => new Map(eligible[i] && useWords ?
            [...stage.temporaries].map(index => [index, [slot(b.i64), slot(b.i64)]]) : []));
        const vectorSources = useWords && (rawWords || gatherWords)
            ? new Set(stages.flatMap((stage, i) => eligible[i] ? [] : stage.sources))
            : new Set(sources);
        const seeds = stages.map((stage, i) => vectorWordInputs && eligible[i]
            ? vectorSeed(stage.value, stage.sources, vectorSources) : undefined);
        const wordSources = new Map();
        if (gatherWords && useWords) {
            for (const [i, stage] of stages.entries()) {
                if (!eligible[i])
                    continue;
                for (const src of stage.sources)
                    if (!wordSources.has(src))
                        wordSources.set(src, [slot(b.i64), slot(b.i64)]);
            }
        }
        const preload = (offset, saved = vectors, address = cursor) => [
            ...[...wordSources].flatMap(([src, words]) => words.map((word, lane) => m.local.set(word, m.i64.load(offset + lane * 8, 1, address(src))))),
            ...[...vectorSources].filter(src => src !== packedInput?.source).map(src => {
                const words = wordSources.get(src);
                const value = words ? m.i64x2.replace_lane(m.i64x2.splat(m.local.get(words[0], b.i64)), 1, m.local.get(words[1], b.i64)) : m.v128.load(offset, 1, address(src));
                return m.local.set(saved.get(src), value);
            }),
        ];
        const emitVector = (stage, offset, saved = vectors, address = cursor) => {
            const packed = stage.packedInput;
            const values = packed
                ? stage.loads.map(load => m.v128.load((offset << (packed.shift - 4)) + load.offset, 1, address(packed.source)))
                : stage.sources.map(src => m.local.get(saved.get(src), b.v128));
            const value = replace.replace(stage.value, values);
            const published = forward ? saved.get(stage.dst) : undefined;
            return m.v128.store(offset, 1, address(stage.dst), published === undefined ? value : m.local.tee(published, value, b.v128));
        };
        const emit = (offset) => [
            ...preload(offset),
            ...stages.flatMap((stage, i) => {
                if (!useWords || !eligible[i])
                    return [emitVector(stage, offset)];
                const word = (lane) => {
                    const load = (index) => {
                        const src = stage.sources[index];
                        const words = wordSources.get(src);
                        if (words)
                            return m.local.get(words[lane], b.i64);
                        if (sharedPipeline && vectorSources.has(src))
                            return m.i64x2.extract_lane(vector(src), lane);
                        return rawWords ? m.i64.load(offset + lane * 8, 1, cursor(src)) :
                            m.i64x2.extract_lane(vector(src), lane);
                    };
                    return mapWord(m, stage.value, lane, load, index => scratch[i].get(index)[lane], wordSlot, lowerRotates);
                };
                if (packWords) {
                    const value = m.i64x2.replace_lane(m.i64x2.splat(word(0)), 1, word(1));
                    return [m.v128.store(offset, 1, cursor(stage.dst), value)];
                }
                return [0, 1].map(lane => m.i64.store(offset + lane * 8, 1, cursor(stage.dst), word(lane)));
            }),
            ...reductions.map(tail => reduceVector(m, replace, tail, vector(tail.source), undefined, populationScratch)),
        ];
        const emitWordPipeline = (width) => {
            const vectorSteps = [];
            const sharedLoads = [];
            const chains = [];
            let pending = [];
            for (let offset = 0; offset < width * 16; offset += 16) {
                const firstChain = chains.length;
                const saved = captureInputs
                    ? new Map([...vectorSources].map(src => [src, slot(b.v128)])) : vectors;
                const vectorOutputs = staggerPipeline || perBlockStores ? [] : vectorSteps;
                (loadGroupEarly ? sharedLoads : vectorSteps).push(...preload(offset, saved));
                for (const [i, stage] of stages.entries()) {
                    if (!eligible[i]) {
                        vectorOutputs.push(emitVector(stage, offset, saved));
                        continue;
                    }
                    const seed = seeds[i];
                    const input = seed && { ...seed, vector: slot(b.v128) };
                    if (input)
                        vectorSteps.push(m.local.set(input.vector, replace.replace(input.expr, stage.sources.slice(input.first, input.first + input.count)
                            .map(src => m.local.get(saved.get(src), b.v128)))));
                    for (const lane of [0, 1]) {
                        const steps = [];
                        const locals = new Map();
                        const address = offset + lane * 8;
                        const extracted = new Map();
                        const load = (index) => {
                            const src = stage.sources[index];
                            if (input && vectorSources.has(src)) {
                                let word = extracted.get(src);
                                if (word === undefined) {
                                    word = slot(b.i64);
                                    extracted.set(src, word);
                                    vectorSteps.push(m.local.set(word, m.i64x2.extract_lane(m.local.get(saved.get(src), b.v128), lane)));
                                }
                                return m.local.get(word, b.i64);
                            }
                            const shared = captureInputs ? saved.get(src) : undefined;
                            return shared === undefined ? m.i64.load(address, 1, cursor(src)) :
                                m.i64x2.extract_lane(m.local.get(shared, b.v128), lane);
                        };
                        const result = mapWord(m, stage.value, lane, load, (index, write) => {
                            if (write)
                                locals.set(index, slot(b.i64));
                            return locals.get(index);
                        }, wordSlot, lowerRotates, steps, input);
                        chains.push([...steps, m.i64.store(address, 1, cursor(stage.dst), result)]);
                    }
                }
                if (shortVectorPipeline || staggerPipeline) {
                    for (let i = firstChain; i < chains.length; i++)
                        vectorSteps.push(chains[i].shift());
                }
                if (staggerPipeline) {
                    vectorSteps.push(...pending);
                    pending = vectorOutputs;
                }
                if (perBlockStores) {
                    const block = chains.splice(firstChain);
                    if (hashFirst)
                        vectorSteps.push(...(block.shift() ?? []));
                    vectorSteps.push(...vectorOutputs, ...block.flat());
                }
            }
            if (perBlockStores)
                return [...sharedLoads, ...vectorSteps];
            const phases = Math.max(...chains.map(chain => chain.length));
            const issue = (phase) => chains.flatMap(chain => phase < chain.length ? [chain[phase]] : []);
            const heads = issue(0);
            const vectorsFirst = sharedFirst || shortVectorPipeline || staggerPipeline || seeds.some(Boolean);
            return [...sharedLoads, ...(vectorsFirst ? [...vectorSteps, ...heads] : [...heads, ...vectorSteps]), ...pending,
                ...Array.from({ length: phases - 1 }, (_, i) => i + 1).flatMap(issue)];
        };
        const emitGroup = (width) => {
            const computes = [];
            const stores = stages.map(() => []);
            for (let offset = 0; offset < width * 16; offset += 16) {
                computes.push(...preload(offset));
                const forwarded = new Map();
                for (const [i, stage] of stages.entries()) {
                    const values = stage.sources.map(src => {
                        const saved = forwarded.get(src);
                        return saved === undefined ? vector(src) : m.local.get(saved, b.v128);
                    });
                    const saved = slot(b.v128);
                    computes.push(m.local.set(saved, replace.replace(stage.value, values)));
                    stores[i].push(m.v128.store(offset, 1, cursor(stage.dst), m.local.get(saved, b.v128)));
                    forwarded.set(stage.dst, saved);
                }
                for (const tail of reductions) {
                    const value = m.local.get(forwarded.get(tail.source), b.v128);
                    const batched = batch.pending.get(tail);
                    computes.push(batched ? batched.update(value, offset / 16) :
                        extrema.update(tail, value, offset / 16) ??
                            reduceVector(m, replace, tail, value, packed.get(tail)?.[offset / 16], populationScratch));
                }
            }
            return [...computes, ...flushPackedReductions(m, packed), ...stores.flat()];
        };
        const emitForwardWords = (width) => {
            const [producer, consumer] = stages;
            const producers = [];
            const chains = [];
            const packedStores = [];
            const meters = [];
            const stagedMeters = this.packedMeter === "staged";
            const issue = () => {
                const phases = Math.max(0, ...chains.map(chain => chain.length));
                for (let phase = 0; phase < phases; ++phase) {
                    for (const chain of chains)
                        if (phase < chain.length)
                            producers.push(chain[phase]);
                    if (phase === 0)
                        producers.push(...meters.splice(0));
                }
                producers.push(...meters.splice(0));
                producers.push(...packedStores);
                chains.length = 0;
                packedStores.length = 0;
            };
            for (let displacement = 0; displacement < width * 16; displacement += 16) {
                const offsetInGroup = flatWordAddresses ? 0 : displacement;
                const position = flatWordAddresses ? slot(b.i32) : undefined;
                if (position !== undefined)
                    producers.push(m.local.set(position, m.i32.add(get(offset), c(displacement))));
                const address = position === undefined ? cursor : (ptr) => indexedAddress(ptr, get(position));
                const saved = new Map([...vectorSources, producer.dst].map(src => [src, slot(b.v128)]));
                const vector = (src) => m.local.get(saved.get(src), b.v128);
                producers.push(...preload(offsetInGroup, saved, address), emitVector(producer, offsetInGroup, saved, address));
                const lane = displacement / 16;
                for (const tail of reductions) {
                    const value = vector(tail.source);
                    const batched = width > 1 ? batch.pending.get(tail) : undefined;
                    const update = (batched ? batched.update(value, lane) : width > 1 ? extrema.update(tail, value, lane) : undefined) ??
                        reduceVector(m, replace, tail, value, undefined, populationScratch);
                    (stagedMeters ? meters : producers).push(update);
                }
                if (packedInput && this.packedVectorControl) {
                    packedStores.push(emitVector(consumer, offsetInGroup, saved, address));
                    continue;
                }
                if (wordLayout === "stagger")
                    issue();
                const words = [];
                for (const lane of [0, 1]) {
                    const locals = new Map();
                    const steps = [];
                    const result = mapWord(m, consumer.value, lane, index => m.i64x2.extract_lane(vector(consumer.sources[index]), lane), (index, write) => {
                        if (write)
                            locals.set(index, wordSlot());
                        return locals.get(index);
                    }, wordSlot, lowerRotates, steps);
                    if (packedWordOutputs) {
                        chains.push(steps);
                        words.push(result);
                    }
                    else
                        chains.push([...steps, m.i64.store(offsetInGroup + lane * 8, 1, address(consumer.dst), result)]);
                }
                if (packedWordOutputs) {
                    const output = m.i64x2.replace_lane(m.i64x2.splat(words[0]), 1, words[1]);
                    packedStores.push(m.v128.store(offsetInGroup, 1, address(consumer.dst), output));
                }
            }
            issue();
            return producers;
        };
        const emitStages = (width) => {
            const values = Array.from({ length: width }, () => new Map());
            const steps = [];
            for (const stage of stages) {
                const stores = [];
                for (const [block, saved] of values.entries()) {
                    const offset = block * 16;
                    const operands = stage.sources.map(src => {
                        let value = saved.get(src);
                        if (value === undefined) {
                            value = slot(b.v128);
                            saved.set(src, value);
                            steps.push(m.local.set(value, m.v128.load(offset, 1, cursor(src))));
                        }
                        return m.local.get(value, b.v128);
                    });
                    const value = slot(b.v128);
                    steps.push(m.local.set(value, replace.replace(stage.value, operands)));
                    stores.push(m.v128.store(offset, 1, cursor(stage.dst), m.local.get(value, b.v128)));
                    saved.set(stage.dst, value);
                }
                steps.push(...stores);
            }
            return steps;
        };
        const run = (width, suffix) => {
            const loop = label + (adaptive ? "-four" : "") + "-as-simd-outputs-" + suffix;
            const enough = () => m.i32.ge_u(get(remaining), c(width));
            const steps = groupForward && width > 1 ? (stagedForward ? emitStages(width) : emitGroup(width)) :
                forwardWords ? emitForwardWords(width) :
                    pipelineWords && useWords && width > 1 ? emitWordPipeline(width) :
                        Array.from({ length: width }, (_, i) => i * 16).flatMap(emit);
            const group = (more) => m.loop(loop, m.block(null, [
                ...steps,
                ...(offset === undefined ? [] : [m.local.set(offset, m.i32.add(get(offset), c(16 * width)))]),
                ...[...cursors].map(([base, ptr]) => m.local.set(ptr, m.i32.add(get(ptr), c((16 * width) << inputShift(base))))),
                m.local.set(remaining, m.i32.sub(get(remaining), c(width))),
                m.br(loop, more()),
            ]));
            return batch.pending.size && (width === 4 || forwardWords && width > 1)
                ? runBatchedReductions(m, batch, loop, remaining, slot, group, width) : m.if(enough(), group(enough));
        };
        const fast = m.block(null, [
            ...reductions.map(tail => m.copyExpression(tail.seed)),
            ...extrema.seed(),
            ...(offset === undefined ? [] : [m.local.set(offset, c(0))]),
            ...[...cursors].map(([ptr, local]) => m.local.set(local, get(ptr))),
            m.local.set(remaining, get(blocks)),
            ...(schedule === "1" || forwardWidth === 1 ? [] : [run(forwardWords ? forwardWidth :
                    schedule === "words2" || schedule === "words-pipeline2" || shortVectorPipeline ? 2 : 4, "group")]),
            ...extrema.finish(),
            run(1, "tail"),
            ...[...indices].map(index => m.local.set(index, get(blocks))),
            ...[...offsets].map(offset => m.local.set(offset, m.i32.shl(m.i32.sub(get(blocks), c(1)), c(4)))),
            ...(packedInput?.baseLocal === undefined ? [] : [
                m.local.set(packedInput.baseLocal, m.i32.add(get(packedInput.source), m.i32.shl(m.i32.sub(get(blocks), c(1)), c(packedInput.shift)))),
            ]),
        ]);
        const minBlocks = forward ? 8 :
            schedule === this.outputSchedule.x64WordPipeline ? 4 : this.outputSchedule.minBlocks;
        const size = adaptive ? m.i32.le_u(m.i32.sub(get(blocks), c(64)), c(256 - 64)) :
            m.i32.ge_u(get(blocks), c(minBlocks));
        const guard = m.if(size, m.block(null, [
            m.local.set(span, m.i64.shl(extend(blocks), m.i64.const(4))),
            m.local.set(capacity, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
            checks.reduce((a, d) => m.i32.and(a, d)),
        ], b.i32), c(0));
        return m.if(guard, fast, m.block(null, original));
    }
    fuseScans(scans) {
        const m = this.module;
        const [first] = scans;
        const api = b;
        const slot = (type) => api._BinaryenFunctionAddVar(this.currentFunction, type);
        const shared = slot(b.v128);
        const read = (n) => m.local.get(n, b.i32);
        const address = m.i32.add(read(first.source), m.i32.shl(read(first.index), m.i32.const(4)));
        const substitute = new SubstituteLoad(m);
        const label = first.label + "-as-simd-fused-scan";
        const increment = m.local.set(first.index, m.i32.add(read(first.index), m.i32.const(1)));
        const scalar = this.scanSchedule === "mixed" ? scans.find(isContinuationMask) : undefined;
        const updates = scans.map(scan => {
            if (scan !== scalar)
                return m.local.set(scan.accumulator, substitute.replace(scan.value, [m.local.get(shared, b.v128)]));
            const bits = (offset) => {
                const word = slot(b.i64);
                const load = m.local.tee(word, m.i64.load(offset, 1, m.copyExpression(address)), b.i64);
                const shifted = m.i64.shl(m.local.get(word, b.i64), m.i64.const(1));
                const leading = m.i64.and(load, m.i64.xor(shifted, m.i64.const(-1)));
                return m.i64.popcnt(m.i64.and(leading, m.i64.const(BigInt.asIntN(64, 0x8080808080808080n))));
            };
            const count = m.i32.wrap(m.i64.add(bits(0), bits(8)));
            return m.local.set(scan.accumulator, m.i32.add(read(scan.accumulator), count));
        });
        const loop = m.loop(label, m.if(m.i32.lt_u(read(first.index), read(first.blocks)), m.block(null, [
            m.local.set(shared, m.v128.load(0, 1, address)), ...updates, increment, m.br(label),
        ])));
        const otherIndices = new Set(scans.map(scan => scan.index));
        otherIndices.delete(first.index);
        const batch = (this.scanSchedule === "batch" || this.scanSchedule === "batch-shared" || this.scanTable || this.scanGpBatch) &&
            scans.every(scan => isLaneMask(scan.mask.value))
            ? this.batchScans(scans, shared, address, substitute, label, slot) : [];
        return m.block(null, [
            m.local.set(first.index, m.i32.const(0)), ...batch,
            loop, ...[...otherIndices].map(index => m.local.set(index, read(first.index))),
        ]);
    }
    batchScans(scans, shared, address, substitute, label, slot) {
        const m = this.module;
        const { blocks, index } = scans[0];
        const read = (n) => m.local.get(n, b.i32);
        const vector = (n) => m.local.get(n, b.v128);
        const remaining = () => m.i32.sub(read(blocks), read(index));
        const enough = () => m.i32.ge_u(remaining(), m.i32.const(this.scanShortBatch ? 16 : 128));
        const batchSize = this.scanShortBatch
            ? m.select(m.i32.ge_u(remaining(), m.i32.const(128)), m.i32.const(128), m.i32.and(remaining(), m.i32.const(-4)))
            : m.i32.const(128);
        const end = slot(b.i32);
        const tmp = slot(b.v128);
        const outer = label + "-batch";
        const table = this.scanTable ? scanByteTable(m, scans.map(scan => scan.mask.value)) : undefined;
        const groupSum = !table && this.scanBanks === 1 ? this.scanGroupSum : 1;
        const packedScan = this.scanGpBatch === "all" ? scans.find(scan => highBytePrefix(scan) !== undefined) :
            this.scanGpBatch === "continuation" && scans.length === 3 ? scans.find(isContinuationMask) : undefined;
        const prefix = packedScan ? highBytePrefix(packedScan) : 0;
        const inner = outer + (table ? "-table" : packedScan ? "-gp" : groupSum > 1 ? `-sum${groupSum}` : "-group");
        const classified = table ? slot(b.v128) : undefined;
        const differences = this.scanSchedule === "batch-shared" ||
            (this.scanGpBatch && process.env["AS_SIMD_ENGINE"] === "jsc") ||
            (this.scanTable && !table && process.env["AS_SIMD_ENGINE"] === "jsc")
            ? sharedScanBytes(scans) : undefined;
        const gpScan = table && this.scanSchedule === "batch-table-mixed" ? scans.find(isContinuationMask) : undefined;
        const gpTotals = packedScan ? [slot(b.i64), slot(b.i64)] : [];
        const readWord = (n) => m.local.get(n, b.i64);
        const gpInput = packedScan ? slot(b.i64) : 0;
        const word = (value) => m.i64.const(BigInt.asIntN(64, value));
        const invert = (value) => m.i64.xor(value, m.i64.const(-1));
        const countPrefix = (input) => {
            const high = m.local.tee(gpInput, input, b.i64);
            const next = m.i64.shl(readWord(gpInput), m.i64.const(1));
            const both = m.i64.and(prefix & 128 ? high : invert(high), prefix & 64 ? next : invert(next));
            return m.i64.shr_u(m.i64.and(both, word(0x8080808080808080n)), m.i64.const(7));
        };
        const banks = Array.from({ length: this.scanBanks }, () => scans.map(scan => scan === gpScan || scan === packedScan ? 0 : slot(b.v128)));
        const pending = groupSum > 1 ? scans.map(() => slot(b.v128)) : [];
        const firstPair = groupSum === 4 ? scans.map(() => slot(b.v128)) : [];
        const zero = () => m.v128.const(Array(16).fill(0));
        const steps = [0, 16, 32, 48].flatMap((offset, block) => {
            const sums = banks[block % banks.length];
            return [
                m.local.set(shared, m.v128.load(0, 1, m.i32.add(m.copyExpression(address), m.i32.const(offset)))),
                ...(table ? [m.local.set(classified, m.v128.and(m.i8x16.swizzle(m.v128.const(table.low), m.v128.and(vector(shared), m.i8x16.splat(m.i32.const(15)))), m.i8x16.swizzle(m.v128.const(table.high), m.v128.and(m.i16x8.shr_u(vector(shared), m.i32.const(4)), m.i8x16.splat(m.i32.const(15))))))] : []),
                ...scans.flatMap((scan, i) => {
                    if (scan === packedScan) {
                        return gpTotals.map((sum, lane) => m.local.set(sum, m.i64.add(readWord(sum), countPrefix(m.i64x2.extract_lane(vector(shared), lane)))));
                    }
                    if (scan === gpScan) {
                        const mask = BigInt.asIntN(64, 0x0101010101010101n * BigInt(table.masks[i]));
                        const count = (lane) => m.i64.popcnt(m.i64.and(m.i64x2.extract_lane(vector(classified), lane), m.i64.const(mask)));
                        return [m.local.set(scan.accumulator, m.i32.add(read(scan.accumulator), m.i32.wrap(m.i64.add(count(0), count(1)))))];
                    }
                    const residual = differences?.get(i);
                    const predicate = table ? m.i8x16.ne(m.v128.and(vector(classified), m.i8x16.splat(m.i32.const(table.masks[i]))), zero()) : residual ? residual.bytes.map(byte => m.i8x16.eq(vector(shared), m.i8x16.splat(m.i32.const(byte))))
                        .reduce((a, b) => m.v128.or(a, b)) : substitute.replace(scan.mask.value, [vector(shared)]);
                    const sum = (delta) => m.local.set(sums[i], m.i8x16.sub(vector(sums[i]), delta));
                    let step;
                    if (groupSum === 1)
                        step = sum(predicate);
                    else if (!(block & 1))
                        step = m.local.set(pending[i], predicate);
                    else {
                        const pair = m.i8x16.add(vector(pending[i]), predicate);
                        step = groupSum === 2 ? sum(pair) : block === 1
                            ? m.local.set(firstPair[i], pair) : sum(m.i8x16.add(vector(firstPair[i]), pair));
                    }
                    return scan.scratch !== undefined && (table || residual)
                        ? [m.local.set(scan.scratch, vector(shared)), step] : [step];
                }),
            ];
        });
        const joined = (i) => banks.map(bank => vector(bank[i])).reduce((a, d) => m.i8x16.add(a, d));
        const flush = scans.flatMap((scan, i) => {
            if (scan === gpScan)
                return [];
            if (scan === packedScan) {
                const low = 0x00ff00ff00ff00ffn;
                const pairs = (sum) => m.i64.add(m.i64.and(readWord(sum), word(low)), m.i64.and(m.i64.shr_u(readWord(sum), m.i64.const(8)), word(low)));
                const widened = m.i64.add(pairs(gpTotals[0]), pairs(gpTotals[1]));
                const total = m.i32.wrap(m.i64.shr_u(m.i64.mul(widened, word(0x0001000100010001n)), m.i64.const(48)));
                return [m.local.set(scan.accumulator, m.i32.add(read(scan.accumulator), total))];
            }
            const lane = (n) => m.i32x4.extract_lane(vector(tmp), n);
            const residual = differences?.get(i);
            const total = residual ? m.i8x16.add(joined(i), joined(residual.from)) : joined(i);
            return [
                m.local.set(tmp, m.i32x4.extadd_pairwise_i16x8_u(m.i16x8.extadd_pairwise_i8x16_u(total))),
                m.local.set(scan.accumulator, m.i32.add(read(scan.accumulator), m.i32.add(m.i32.add(lane(0), lane(1)), m.i32.add(lane(2), lane(3))))),
            ];
        });
        return [m.if(enough(), m.loop(outer, m.block(null, [
                ...banks.flat().filter(sum => sum !== 0).map(sum => m.local.set(sum, zero())),
                ...gpTotals.map(sum => m.local.set(sum, m.i64.const(0))),
                m.local.set(end, m.i32.add(read(index), batchSize)),
                m.loop(inner, m.block(null, [...steps,
                    m.local.set(index, m.i32.add(read(index), m.i32.const(4))),
                    m.br(inner, m.i32.ne(read(index), read(end))),
                ])),
                ...flush, m.br(outer, enough()),
            ])))];
    }
    fuse(stages, original, reductions) {
        const [first, ...later] = stages;
        const { dst } = first;
        const tuned = this.exactMapProfile !== undefined && later.length === 1 && !reductions.length && exactMaskedBlend(first, later[0]);
        const auxiliary = (this.exactMapInputs || tuned) && !first.packedInput
            ? [...new Set(later.flatMap(stage => stage.sources.filter(src => src !== dst)))] : [];
        if (!auxiliary.length || auxiliary.length > 2)
            return this.fuseGuarded(stages, original, reductions);
        const m = this.module;
        const exit = first.label + "-as-simd-exact-exit";
        const choose = (index, exact) => {
            if (index === auxiliary.length)
                return exact.length ?
                    this.fuseGuarded(stages, [], reductions, exact, exit) : m.nop();
            const source = auxiliary[index];
            const equal = m.i32.eq(m.local.get(source, b.i32), m.local.get(dst, b.i32));
            return m.if(equal, choose(index + 1, [...exact, source]), choose(index + 1, exact));
        };
        return m.block(exit, [
            this.fuseGuarded(stages, [], reductions, [], exit),
            choose(0, []),
            ...original,
        ]);
    }
    fuseGuarded(stages, original, reductions, exact = [], exit, prefix) {
        const m = this.module;
        const [first, ...later] = stages;
        const { dst } = first;
        const packedInput = first.packedInput;
        const { indices, offsets } = loopLocals([...stages, ...reductions]);
        const api = b;
        const slot = (type) => api._BinaryenFunctionAddVar(this.currentFunction, type);
        const blocks = prefix ? slot(b.i32) : first.blocks;
        const readsPrevious = (source) => source === dst || exact.includes(source);
        const permutation = this.composeByteMaps;
        const byteMap = (permutation === "1" || permutation === "swizzle" || permutation === "shuffle") &&
            later.length && !packedInput && first.sources.length &&
            first.sources.every(source => source === first.sources[0]) &&
            later.every(stage => stage.sources.every(readsPrevious))
            ? byteMapChain(m, stages.map(stage => stage.value), permutation) : undefined;
        const composed = byteMap?.emit;
        const byteBatch = this.byteMapBatch;
        const wordMaps = byteMap && !reductions.length &&
            (byteBatch === "simd4" || byteBatch === "mixed4" || byteBatch === "gp4")
            ? replicatedByteWords(m, byteMap.bytes) : undefined;
        const laterReads = later.flatMap(stage => stage.sources.filter(src => !readsPrevious(src)));
        const auxiliary = new Set(laterReads);
        const readCounts = new Map();
        for (const source of [...first.sources, ...laterReads]) {
            readCounts.set(source, (readCounts.get(source) ?? 0) + 1);
        }
        const sources = [...readCounts.keys()];
        const tunedCursors = this.exactMapCursors === undefined && this.exactMapProfile === "staged" &&
            later.length === 1 && !reductions.length && exactMaskedBlend(first, later[0]);
        const sharedOutput = exact.length && (tunedCursors || this.exactMapCursors === "1") ? slot(b.i32) : undefined;
        const usesOutput = (source) => sharedOutput !== undefined && readsPrevious(source);
        const inputs = new Map(sources.filter(source => !usesOutput(source)).map(source => [source, slot(b.i32)]));
        const cursor = (source) => usesOutput(source) ? sharedOutput : inputs.get(source);
        const cursorReads = new Map();
        for (const [source, count] of readCounts) {
            if (source === packedInput?.source)
                continue;
            const index = cursor(source);
            cursorReads.set(index, (cursorReads.get(index) ?? 0) + count);
        }
        const reused = new Map([...cursorReads].filter(([, count]) => count > 1).map(([index]) => [index, slot(b.v128)]));
        const output = sharedOutput ?? slot(b.i32), remaining = slot(b.i32), saved = slot(b.i32);
        const span = slot(b.i64), capacity = slot(b.i64);
        const c = (n) => m.i32.const(n);
        const get = (n) => m.local.get(n, b.i32);
        const extend = (n) => m.i64.extend_u(get(n));
        const prefixSpans = prefix ? stages.map(() => slot(b.i64)) : undefined;
        const largest = prefix && stages.length > 2 ? slot(b.i32) : undefined;
        const end = (n, extent = span) => {
            const bytes = m.local.get(extent, b.i64);
            return m.i64.add(extend(n), n === packedInput?.source ?
                m.i64.shl(bytes, m.i64.const(packedInput.shift - 4)) : bytes);
        };
        const fits = (n, extent) => m.i64.le_u(end(n, extent), m.local.get(capacity, b.i64));
        const prefixDstEnd = () => {
            if (largest !== undefined)
                return m.i64.add(extend(dst), m.i64.shl(extend(largest), m.i64.const(4)));
            const [firstSpan, secondSpan] = prefixSpans;
            return m.select(m.i32.lt_u(get(first.blocks), get(later[0].blocks)), end(dst, secondSpan), end(dst, firstSpan));
        };
        const laterUses = prefixSpans ? later.flatMap((stage, i) => [...new Set(stage.sources.filter(src => !readsPrevious(src)))].map(src => ({ src, extent: prefixSpans[i + 1] }))) : [...auxiliary].map(src => ({ src, extent: span }));
        const checked = prefixSpans ? [
            m.i64.le_u(prefixDstEnd(), m.local.get(capacity, b.i64)),
            ...[...new Set(first.sources)].map(source => fits(source, prefixSpans[0])),
            ...laterUses.map(({ src, extent }) => fits(src, extent)),
        ] : [...sources, dst].map(source => fits(source));
        let safe = checked.reduce((prev, next) => m.i32.and(prev, next));
        for (const src of new Set(first.sources)) {
            const independent = m.i32.or(m.i32.le_u(get(dst), get(src)), m.i64.le_u(end(src, prefixSpans?.[0]), extend(dst)));
            safe = m.i32.and(safe, independent);
        }
        for (const { src, extent } of laterUses) {
            const independent = m.i32.or(m.i64.le_u(prefixSpans ? prefixDstEnd() : end(dst), extend(src)), m.i64.le_u(end(src, extent), extend(dst)));
            safe = m.i32.and(safe, independent);
        }
        const substitute = new SubstituteLoad(m);
        const label = first.label + (exact.length ? "-exact-" + exact.join("-") : "") +
            (reductions.length ? "-as-simd-fused-reduction" : prefix ? "-as-simd-fused-prefix" : "-as-simd-fused-map");
        const populationScratch = reductions.some(tail => tail.population) ? slot(b.v128) : undefined;
        const mapped = reductions.length ? slot(b.v128) : 0;
        const repeatsPrevious = (stage) => stage.sources.filter(readsPrevious).length > 1;
        const repeatedInput = later.some(repeatsPrevious) ? slot(b.v128) : undefined;
        const thresholds = new Map();
        const railsOnly = this.thresholdSchedule === "rails";
        if ((railsOnly || this.thresholdSchedule === "simd" || this.thresholdSchedule === "swar") &&
            process.env["AS_SIMD_SATURATED_THRESHOLD"] !== "0" && stages.length === 1 &&
            !packedInput && first.loads.length === 1) {
            for (const tail of reductions) {
                const mask = tail.mask;
                if (mask?.op !== b.BitmaskVecI8x16 && mask?.op !== b.BitmaskVecI16x8)
                    continue;
                if (railsOnly && (mask.op !== b.BitmaskVecI16x8 ||
                    (!binary(mask.value, b.EqVecI16x8) && !binary(mask.value, b.NeVecI16x8))))
                    continue;
                const plan = saturatedThreshold(m, mask.value, first.value);
                if (plan && b.getExpressionId(plan.input) === b.LoadId &&
                    plan.bits === (mask.op === b.BitmaskVecI8x16 ? 8 : 16))
                    thresholds.set(tail, plan);
            }
        }
        const sourceValue = thresholds.size ? slot(b.v128) : undefined;
        const sourceVector = () => m.local.get(sourceValue, b.v128);
        const groupedReductions = this.reductionSchedule === "4" &&
            !(this.compactPopulation && reductions.every(tail => tail.population)) ? reductions : [];
        const batch = batchReductions(m, substitute, this.batchByteCounts ? groupedReductions : [], slot, { halfwords: !!packedInput, halfwordThresholds: thresholds,
            sums: this.batchByteSums, bytePopulation: this.bytePopulation });
        const wordThresholds = new Set();
        if (this.thresholdSchedule === "swar") {
            for (const tail of groupedReductions) {
                const plan = thresholds.get(tail);
                if (!plan)
                    continue;
                batch.pending.set(tail, batchWordThreshold(m, tail, plan, slot(b.i64)));
                wordThresholds.add(tail);
            }
        }
        if (thresholds.size)
            batch.blocks = Math.min(batch.blocks, 124);
        if (this.countSchedule === "simd" || this.countSchedule === "mixed" || this.countSchedule === "gp") {
            for (const tail of groupedReductions) {
                const vector = batch.pending.get(tail);
                if (!vector || !tail.mask || thresholds.has(tail) ||
                    (tail.mask.op !== b.BitmaskVecI8x16 && tail.mask.op !== b.BitmaskVecI16x8))
                    continue;
                const plan = packedComparisonThreshold(m, tail.mask.value);
                if (!plan || b.getExpressionId(plan.input) !== b.LoadId ||
                    plan.bits !== (tail.mask.op === b.BitmaskVecI8x16 ? 8 : 16))
                    continue;
                batch.blocks = Math.min(batch.blocks, 124);
                if (this.countSchedule === "simd")
                    continue;
                const packedCount = batchWordThreshold(m, tail, plan, slot(b.i64));
                batch.pending.set(tail, this.countSchedule === "mixed"
                    ? alternateThresholdCounts(m, vector, packedCount) : packedCount);
            }
        }
        const packed = packedReductionSlots(this.packCounts
            ? groupedReductions.filter(reduction => !batch.pending.has(reduction)) : [], slot);
        const extrema = splitExtrema(m, substitute, groupedReductions, slot, this.extremaWidth);
        const canSchedule = groupedReductions.length !== 0 && !packedInput && sources.length <= 3;
        const tunedLoads = this.reductionLoads === undefined && this.tuneReductionLoads && stages.length === 1 &&
            sources.length === 2 && stagedStatistics(first.value, reductions);
        const carryOffset = prefix === "staged-carry" ||
            canSchedule && (this.reductionLoads === "carry" || this.reductionLoads === "staged-carry");
        const endIndexed = carryOffset || prefix === "indexed" ||
            canSchedule && (tunedLoads || this.reductionLoads === "end" || this.reductionLoads === "staged-end");
        const staged = prefix === "staged" || prefix === "staged-carry" ||
            canSchedule && (tunedLoads || this.reductionLoads === "staged" ||
                this.reductionLoads === "staged-end" || this.reductionLoads === "staged-carry");
        const position = endIndexed ? slot(b.i32) : undefined;
        const displacement = (count) => m.i32.shl(m.i32.sub(c(0), count), c(4));
        const emit = (offset, lane, hoist) => {
            const address = (base) => position === undefined || lane === undefined ? get(base) :
                m.i32.add(get(base), get(position));
            const load = (source) => m.v128.load(offset, 1, address(cursor(source)));
            const prepare = [];
            const values = packedInput
                ? first.loads.map(input => m.v128.load((offset << (packedInput.shift - 4)) + input.offset, 1, get(inputs.get(packedInput.source))))
                : first.sources.map(load);
            if (sourceValue !== undefined) {
                prepare.push(m.local.set(sourceValue, values[0]));
                values[0] = sourceVector();
            }
            let value = composed ? composed(values[0]) : substitute.replace(first.value, values);
            for (const stage of composed ? [] : later) {
                const share = repeatedInput !== undefined && repeatsPrevious(stage);
                if (share)
                    prepare.push(m.local.set(repeatedInput, value));
                value = substitute.replace(stage.value, stage.sources.map(src => !readsPrevious(src) ? load(src) : share ? m.local.get(repeatedInput, b.v128) : value));
            }
            if (reused.size) {
                const share = new ShareMapLoads(m, reused);
                for (let i = 0; i < prepare.length; i++)
                    prepare[i] = share.share(prepare[i]);
                value = share.share(value);
            }
            if (hoist) {
                for (let i = 0; i < prepare.length; i++)
                    prepare[i] = hoist.schedule(prepare[i]);
                value = hoist.schedule(value);
            }
            if (!reductions.length)
                return [...prepare, m.v128.store(offset, 1, address(output), value)];
            const getMapped = () => m.local.get(mapped, b.v128);
            return [
                ...prepare,
                m.local.set(mapped, value),
                m.v128.store(offset, 1, address(output), getMapped()),
                ...reductions.map(reduction => {
                    const batched = lane === undefined ? undefined : batch.pending.get(reduction);
                    const threshold = thresholds.get(reduction);
                    if (batched && wordThresholds.has(reduction))
                        return batched.update(sourceVector(), lane);
                    const flags = threshold?.compare(sourceVector());
                    if (batched)
                        return batched.update(getMapped(), lane, flags);
                    const predicate = lane === undefined ? undefined : packed.get(reduction)?.[lane];
                    return (lane === undefined ? undefined : extrema.update(reduction, getMapped(), lane)) ??
                        reduceVector(m, substitute, reduction, getMapped(), predicate, populationScratch, flags);
                }),
            ];
        };
        const advance = (size) => [
            ...[...inputs].map(([src, input]) => m.local.set(input, m.i32.add(get(input), c(src === packedInput?.source ? size << (packedInput.shift - 4) : size)))),
            m.local.set(output, m.i32.add(get(output), c(size))),
        ];
        const group = label + "-group4";
        const byteGroup = label + "-channel-group4";
        const packedMapGroup = wordMaps ? m.if(m.i32.ge_u(get(remaining), c(4)), m.loop(byteGroup, m.block(null, [
            ...[0, 16, 32, 48].flatMap((offset, lane) => {
                if (byteBatch === "simd4" || byteBatch === "mixed4" && !(lane & 1))
                    return emit(offset);
                const source = cursor(first.sources[0]);
                const words = [slot(b.i64), slot(b.i64)];
                return [
                    ...words.map((word, i) => m.local.set(word, m.i64.load(offset + i * 8, 1, get(source)))),
                    ...words.map((word, i) => m.i64.store(offset + i * 8, 1, get(output), wordMaps[i](m.local.get(word, b.i64)))),
                ];
            }),
            ...advance(64),
            m.local.set(remaining, m.i32.sub(get(remaining), c(4))),
            m.br(byteGroup, m.i32.ge_u(get(remaining), c(4))),
        ]))) : undefined;
        const makeGroup = (more, boundary) => {
            const loads = [];
            const steps = [0, 16, 32, 48].flatMap((offset, lane) => {
                const hoist = staged ? new HoistVectorLoads(m, this.currentFunction) : undefined;
                const step = emit(offset, lane, hoist);
                if (hoist)
                    loads.push(hoist.loads);
                return step;
            });
            loads.reverse();
            const fetch = loads[0]?.flatMap((_, input) => loads.map(iteration => iteration[input])) ?? [];
            const operations = [...fetch, ...steps, ...flushPackedReductions(m, packed)];
            if (carryOffset) {
                const end = slot(b.i32);
                const next = m.local.tee(position, m.i32.add(get(position), c(64)), b.i32);
                return m.block(null, [
                    m.local.set(position, displacement(get(remaining))),
                    m.local.set(end, displacement(boundary())),
                    m.loop(group, m.block(null, [...operations, m.br(group, m.i32.ne(next, get(end)))])),
                    m.local.set(remaining, boundary()),
                ]);
            }
            return m.loop(group, m.block(null, [
                ...(position === undefined ? [] : [m.local.set(position, displacement(get(remaining)))]),
                ...operations,
                ...(endIndexed ? [] : advance(64)),
                m.local.set(remaining, m.i32.sub(get(remaining), c(4))),
                m.br(group, more()),
            ]));
        };
        const enough = () => m.i32.ge_u(get(remaining), c(4));
        const grouped = groupedReductions.length
            ? [runBatchedReductions(m, batch, label, remaining, slot, makeGroup)]
            : prefix && prefix !== "ordered"
                ? [m.if(enough(), makeGroup(enough, () => m.i32.and(get(remaining), c(3))))] : [];
        const loop = m.loop(label, m.block(null, [
            m.local.set(remaining, m.i32.sub(m.local.tee(saved, get(remaining), b.i32), c(1))),
            m.if(get(saved), m.block(null, [
                ...emit(0),
                ...advance(16),
                m.br(label),
            ])),
        ]));
        const spanEnd = (base) => endIndexed ?
            m.i32.add(get(base), m.i32.wrap(m.local.get(span, b.i64))) : get(base);
        const resume = endIndexed ? [...inputs.values(), output].map(base => m.local.set(base, m.i32.add(get(base), displacement(get(remaining))))) : [];
        const suffix = prefix && this.fusePrefixSuffix ? this.prefixSuffix(stages, label, prefix, slot) : undefined;
        const finish = prefix ? stages.flatMap(stage => {
            const tail = stage.label + "-as-simd-prefix-tail";
            const stop = suffix && stage.blocks === suffix.bound ? suffix.start : stage.blocks;
            return [
                m.local.set(stage.index, get(blocks)),
                m.loop(tail, m.if(m.i32.lt_u(get(stage.index), get(stop)), m.block(null, [
                    m.copyExpression(stage.write),
                    m.local.set(stage.index, m.i32.add(get(stage.index), c(1))),
                    m.br(tail),
                ]))),
                ...(stop === stage.blocks ? [] : [m.local.set(stage.index, get(stage.blocks))]),
                ...(stage.offset === undefined ? [] : [
                    m.local.set(stage.offset, m.i32.shl(m.i32.sub(get(stage.blocks), c(1)), c(4))),
                ]),
            ];
        }) : [
            ...[...indices].map(n => m.local.set(n, get(blocks))),
            ...[...offsets].map(n => m.local.set(n, m.i32.shl(m.i32.sub(get(blocks), c(1)), c(4)))),
        ];
        const fast = m.block(null, [
            ...reductions.map(reduction => m.copyExpression(reduction.seed)),
            ...extrema.seed(),
            ...[...inputs].map(([source, input]) => m.local.set(input, spanEnd(source))),
            m.local.set(output, spanEnd(dst)), m.local.set(remaining, get(blocks)),
            ...(packedMapGroup === undefined ? [] : [packedMapGroup]),
            ...grouped, ...extrema.finish(), ...resume, loop,
            ...(suffix?.setup ?? []), ...finish, ...(suffix?.loops ?? []),
            ...(packedInput?.baseLocal === undefined ? [] : [
                m.local.set(packedInput.baseLocal, m.i32.add(get(packedInput.source), m.i32.shl(m.i32.sub(get(blocks), c(1)), c(packedInput.shift)))),
            ]),
            ...(exit === undefined ? [] : [m.br(exit)]),
        ]);
        const minimum = this.shortPopulation && groupedReductions.some(tail => tail.population) ? 4 : 8;
        const guard = m.if(m.i32.ge_u(get(blocks), c(minimum)), m.block(null, [
            m.local.set(span, m.i64.shl(extend(blocks), m.i64.const(4))),
            ...(prefixSpans?.map((extent, index) => m.local.set(extent, m.i64.shl(extend(stages[index].blocks), m.i64.const(4)))) ?? []),
            m.local.set(capacity, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
            safe,
        ], b.i32), c(0));
        const fused = m.if(guard, fast, exit === undefined ? m.block(null, original) : undefined);
        if (!prefix)
            return fused;
        const other = later[0].blocks;
        const shortest = m.local.set(blocks, m.select(m.i32.lt_u(get(first.blocks), get(other)), get(first.blocks), get(other)));
        if (largest === undefined)
            return m.block(null, [shortest, fused]);
        return m.block(null, [
            shortest,
            m.local.set(largest, m.select(m.i32.lt_u(get(first.blocks), get(other)), get(other), get(first.blocks))),
            ...later.slice(1).flatMap(stage => [
                m.local.set(blocks, m.select(m.i32.lt_u(get(stage.blocks), get(blocks)), get(stage.blocks), get(blocks))),
                m.local.set(largest, m.select(m.i32.lt_u(get(largest), get(stage.blocks)), get(stage.blocks), get(largest))),
            ]),
            fused,
        ]);
    }
    prefixSuffix(stages, label, prefix, slot) {
        if (stages.length < 3)
            return;
        const bound = stages[stages.length - 1].blocks;
        const active = stages.filter(stage => stage.blocks === bound);
        if (active.length < 2 || active.length === stages.length)
            return;
        const other = [...new Set(stages.filter(stage => stage.blocks !== bound).map(stage => stage.blocks))];
        const m = this.module;
        const start = slot(b.i32), index = slot(b.i32);
        const get = (local) => m.local.get(local, b.i32);
        const c = (value) => m.i32.const(value);
        const setup = [
            m.local.set(start, get(other[0])),
            ...other.slice(1).map(limit => m.local.set(start, m.select(m.i32.lt_u(get(start), get(limit)), get(limit), get(start)))),
            m.local.set(start, m.select(m.i32.lt_u(get(start), get(bound)), get(start), get(bound))),
            m.local.set(index, get(start)),
        ];
        const { dst } = active[0];
        const substitute = new SubstituteLoad(m);
        const shared = active.slice(1).some(stage => stage.dstReads > 1) ? slot(b.v128) : undefined;
        const emit = (offset) => {
            const address = (base) => m.i32.add(get(base), m.i32.shl(get(index), c(4)));
            const load = (base) => m.v128.load(offset, 1, address(base));
            let value = substitute.replace(active[0].value, active[0].sources.map(load));
            const prepare = [];
            for (const stage of active.slice(1)) {
                const save = stage.dstReads > 1;
                if (save)
                    prepare.push(m.local.set(shared, value));
                value = substitute.replace(stage.value, stage.sources.map(src => src !== dst ? load(src) : save ? m.local.get(shared, b.v128) : value));
            }
            return [...prepare, m.v128.store(offset, 1, address(dst), value)];
        };
        const run = (width) => {
            const tail = label + "-suffix-" + width;
            const more = () => width === 1 ? m.i32.lt_u(get(index), get(bound)) :
                m.i32.ge_u(m.i32.sub(get(bound), get(index)), c(width));
            return m.if(more(), m.loop(tail, m.block(null, [
                ...Array.from({ length: width }, (_, i) => emit(i * 16)).flat(),
                m.local.set(index, m.i32.add(get(index), c(width))),
                m.br(tail, more()),
            ])));
        };
        return { start, bound, setup, loops: prefix === "ordered" ? [run(1)] : [run(4), run(1)] };
    }
}
