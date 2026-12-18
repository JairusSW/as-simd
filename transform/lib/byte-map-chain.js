import b from "assemblyscript/binaryen";
import { literalByteVector } from "./bounded-swizzle.js";
import { integerSplat } from "./integer-splat.js";
export const zeroByte = { source: 0, keep: 0, flip: 0 };
export const identityBytes = Array.from({ length: 16 }, (_, source) => ({ source, keep: 255, flip: 0 }));
export const byteMaskOperations = ["and", "andnot", "or", "xor"];
const bitwise = [b.AndVec128, b.AndNotVec128, b.OrVec128, b.XorVec128];
const byteMapBinary = new Set([...bitwise, b.SwizzleVecI8x16]);
export function maskBytes(input, constant, operation) {
    return input.map(({ source, keep, flip }, lane) => {
        const c = constant[lane];
        if (operation === "xor")
            return { source, keep, flip: flip ^ c };
        if (operation === "or")
            return { source, keep: keep & ~c, flip: flip | c };
        const mask = operation === "andnot" ? c ^ 255 : c;
        return { source, keep: keep & mask, flip: flip & mask };
    });
}
function analyzeByteMap(m, values, permutation, capture) {
    let previous = identityBytes;
    let operations = 0;
    let permutations = 0;
    let budget = 64;
    for (const value of values) {
        const locals = new Map();
        function read(expr) {
            if (--budget < 0)
                return;
            const node = b.getExpressionInfo(expr);
            if (!capture && node.id === b.LoadId && node.type === b.v128)
                return previous;
            if (node.id === b.LocalGetId)
                return capture ? capture(expr) : locals.get(node.index);
            if (node.id === b.LocalSetId && !capture) {
                const tee = node;
                if (!tee.isTee)
                    return;
                const captured = read(tee.value);
                if (captured)
                    locals.set(tee.index, captured);
                return captured;
            }
            if (node.id === b.SIMDShuffleId) {
                const shuffle = node;
                const operand = (input) => expandedBytes(m, input)?.map(flip => ({ ...zeroByte, flip })) ?? read(input);
                const left = operand(shuffle.left), right = operand(shuffle.right);
                if (!left || !right)
                    return;
                operations++;
                permutations++;
                return Array.from(shuffle.mask, index => index < 16 ? left[index] : right[index - 16]);
            }
            if (node.id !== b.BinaryId)
                return capture?.(expr);
            const pair = node;
            if (pair.op === b.SwizzleVecI8x16) {
                const indices = expandedBytes(m, pair.right);
                if (!indices)
                    return capture?.(expr);
                const input = read(pair.left);
                if (!input)
                    return;
                const inner = b.getExpressionInfo(pair.left);
                if (!capture || inner.id !== b.BinaryId || inner.op !== b.SwizzleVecI8x16 ||
                    !expandedBytes(m, inner.right)) {
                    operations++;
                    permutations++;
                }
                return indices.map(index => input[index] ?? zeroByte);
            }
            const operation = byteMaskOperations[bitwise.indexOf(pair.op)];
            if (!operation)
                return capture?.(expr);
            const right = expandedBytes(m, pair.right);
            const constant = right ?? (pair.op === b.AndNotVec128 ? undefined : expandedBytes(m, pair.left));
            if (!constant)
                return capture?.(expr);
            const input = read(right ? pair.left : pair.right);
            if (!input)
                return;
            operations++;
            return maskBytes(input, constant, operation);
        }
        const next = read(value);
        if (!next)
            return;
        previous = next;
    }
    if (capture && (!permutations || permutations === operations))
        return;
    const constant = previous.map(byte => byte.keep === 0 ? byte.flip : 0);
    if (previous.every(byte => byte.keep === 0))
        return { bytes: previous, emit: () => m.v128.const(constant) };
    const onlyOr = previous.every(byte => !(byte.flip & byte.keep));
    const fromOneInput = permutation !== "1";
    const opaque = (byte) => !byte.keep && onlyOr && byte.flip === 255;
    const order = previous.map((byte, i) => {
        if (byte.keep || fromOneInput && opaque(byte))
            return byte.source;
        if (permutation === "shuffle")
            return i;
        return permutation === "swizzle" ? 255 : i + 16;
    });
    const keep = previous.map(byte => permutation === "shuffle" && !opaque(byte) ? byte.keep : byte.keep || 255);
    const flip = previous.map(byte => fromOneInput || byte.keep ? byte.flip : 0);
    const shuffle = order.some((source, i) => source !== i);
    const mask = keep.some(bits => bits !== 255);
    const mix = flip.some(Boolean);
    if (Number(shuffle) + Number(mask) + Number(mix) >= operations)
        return { bytes: previous };
    const fill = permutation === "shuffle" ? identityBytes.map(() => 0) : constant;
    const emit = (input) => {
        let result = !shuffle ? input : permutation === "swizzle" ? m.i8x16.swizzle(input, m.v128.const(order))
            : m.i8x16.shuffle(input, m.v128.const(fill), order);
        if (mask)
            result = m.v128.and(result, m.v128.const(keep));
        if (mix)
            result = onlyOr ? m.v128.or(result, m.v128.const(flip)) : m.v128.xor(result, m.v128.const(flip));
        return result;
    };
    return { bytes: previous, emit };
}
export function byteMapChain(m, values, permutation) {
    return analyzeByteMap(m, values, permutation);
}
export function foldByteMap(m, expr) {
    const op = b.getExpressionInfo(expr);
    if (op.id !== b.SIMDShuffleId && (op.id !== b.BinaryId ||
        !byteMapBinary.has(op.op)))
        return expr;
    let input = 0;
    let local;
    const permutation = process.env["AS_SIMD_PERMUTATIONS"] === "shuffle" ? "1" : "swizzle";
    const map = analyzeByteMap(m, [expr], permutation, value => {
        if (b.getExpressionType(value) !== b.v128)
            return;
        const node = b.getExpressionInfo(value);
        if (input && (node.id !== b.LocalGetId || node.index !== local))
            return;
        if (!input) {
            input = value;
            if (node.id === b.LocalGetId)
                local = node.index;
            if (node.id === b.LocalSetId) {
                const store = node;
                if (store.isTee)
                    local = store.index;
            }
        }
        return identityBytes;
    });
    if (!map?.emit || !input)
        return expr;
    const result = map.emit(input);
    return map.bytes.every(byte => byte.keep === 0) && b.getExpressionId(input) !== b.LocalGetId ?
        m.block(null, [m.drop(input), result], b.v128) : result;
}
export function byteReplication(bytes, start) {
    const lanes = bytes.slice(start, start + 8);
    const channel = [0, 1, 2, 3].find(channel => lanes.every(({ source, keep }, i) => !keep || source === start + (i & 4) + channel));
    const keep = lanes.reduce((mask, byte, i) => mask | BigInt(byte.keep) << BigInt(i * 8), 0n);
    if (channel === undefined || !keep)
        return;
    const flip = lanes.reduce((mask, byte, i) => mask | BigInt(byte.flip) << BigInt(i * 8), 0n);
    const repeated = (keep >> 32n) === (keep & 0xffffffffn) &&
        lanes.every(({ keep }) => keep === 0 || keep === 255);
    const multiplier = repeated ? keep & 0x01010101n : 0x01010101n;
    return { channel, multiplier, keep, flip, repeated };
}
export function replicatedByteWords(m, bytes) {
    const words = [];
    for (const start of [0, 8]) {
        const plan = byteReplication(bytes, start);
        if (!plan)
            return;
        const { channel, keep, flip, multiplier, repeated } = plan;
        words.push(input => {
            const shifted = channel ? m.i64.shr_u(input, m.i64.const(channel * 8)) : input;
            let result = m.i64.mul(m.i64.and(shifted, m.i64.const(0x000000ff000000ffn)), m.i64.const(multiplier));
            if (!repeated)
                result = m.i64.and(result, m.i64.const(BigInt.asIntN(64, keep)));
            if (flip)
                result = m.i64.xor(result, m.i64.const(BigInt.asIntN(64, flip)));
            return result;
        });
    }
    return words;
}
function expandedBytes(m, expr) {
    const bytes = literalByteVector(m, expr);
    if (bytes)
        return Array.from({ length: 16 }, (_, i) => bytes[i % bytes.length]);
    for (const width of [16, 32]) {
        const splat = integerSplat(m, expr, width);
        if (splat !== undefined)
            return Array.from({ length: 16 }, (_, i) => (splat >>> (i % (width / 8) * 8)) & 255);
    }
    return;
}
