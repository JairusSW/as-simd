import b from "assemblyscript/binaryen";
import { literalByteVector } from "./bounded-swizzle.js";
import { integerSplat } from "./integer-splat.js";

export type MappedByte = { source: number; keep: number; flip: number };
export const zeroByte: MappedByte = { source: 0, keep: 0, flip: 0 };
export const identityBytes = Array.from({ length: 16 }, (_, source) => ({ source, keep: 255, flip: 0 }));
export const byteMaskOperations = ["and", "andnot", "or", "xor"] as const;
const bitwise = [b.AndVec128, b.AndNotVec128, b.OrVec128, b.XorVec128];
const byteMapBinary = new Set([...bitwise, b.SwizzleVecI8x16]);
export type ByteMapPermutation = "1" | "swizzle" | "shuffle";
type ByteMap = { bytes: readonly MappedByte[]; emit?: (input: number) => number };

export function maskBytes(input: readonly MappedByte[], constant: readonly number[],
  operation: typeof byteMaskOperations[number]): MappedByte[] {
  return input.map(({ source, keep, flip }, lane) => {
    const c = constant[lane];
    if (operation === "xor") return { source, keep, flip: flip ^ c };
    if (operation === "or") return { source, keep: keep & ~c, flip: flip | c };
    const mask = operation === "andnot" ? c ^ 255 : c;
    return { source, keep: keep & mask, flip: flip & mask };
  });
}

function analyzeByteMap(
  m: b.Module, values: readonly number[], permutation: ByteMapPermutation,
  capture?: (expr: number) => MappedByte[] | undefined,
): ByteMap | undefined {
  let previous = identityBytes;
  let operations = 0;
  let permutations = 0;
  let budget = 64;
  for (const value of values) {
    const locals = new Map<number, MappedByte[]>();
    function read(expr: number): MappedByte[] | undefined {
      if (--budget < 0) return;
      const node = b.getExpressionInfo(expr);
      if (!capture && node.id === b.LoadId && node.type === b.v128) return previous;
      if (node.id === b.LocalGetId) return capture ? capture(expr) : locals.get((node as b.LocalGetInfo).index);
      if (node.id === b.LocalSetId && !capture) {
        const tee = node as b.LocalSetInfo;
        if (!tee.isTee) return;
        const captured = read(tee.value);
        if (captured) locals.set(tee.index, captured);
        return captured;
      }
      if (node.id === b.SIMDShuffleId) {
        const shuffle = node as b.SIMDShuffleInfo;
        const operand = (input: number) =>
          expandedBytes(m, input)?.map(flip => ({ ...zeroByte, flip })) ?? read(input);
        const left = operand(shuffle.left), right = operand(shuffle.right);
        if (!left || !right) return;
        operations++;
        permutations++;
        return Array.from(shuffle.mask, index => index < 16 ? left[index] : right[index - 16]);
      }
      if (node.id !== b.BinaryId) return capture?.(expr);
      const pair = node as b.BinaryInfo;
      if (pair.op === b.SwizzleVecI8x16) {
        const indices = expandedBytes(m, pair.right);
        if (!indices) return capture?.(expr);
        const input = read(pair.left);
        if (!input) return;
        // The existing permutation pass already composes adjacent
        // constant swizzles, so charge only for the resulting swizzle.
        const inner = b.getExpressionInfo(pair.left) as b.BinaryInfo;
        if (!capture || inner.id !== b.BinaryId || inner.op !== b.SwizzleVecI8x16 ||
            !expandedBytes(m, inner.right)) {
          operations++;
          permutations++;
        }
        return indices.map(index => input[index] ?? zeroByte);
      }
      const operation = byteMaskOperations[bitwise.indexOf(pair.op)];
      if (!operation) return capture?.(expr);
      const right = expandedBytes(m, pair.right);
      const constant = right ?? (pair.op === b.AndNotVec128 ? undefined : expandedBytes(m, pair.left));
      if (!constant) return capture?.(expr);
      const input = read(right ? pair.left : pair.right);
      if (!input) return;
      operations++;
      return maskBytes(input, constant, operation);
    }
    const next = read(value);
    if (!next) return;
    previous = next;
  }
  if (capture && (!permutations || permutations === operations)) return;
  const constant = previous.map(byte => byte.keep === 0 ? byte.flip : 0);
  if (previous.every(byte => byte.keep === 0)) return { bytes: previous, emit: () => m.v128.const(constant) };
  const onlyOr = previous.every(byte => !(byte.flip & byte.keep));
  const fromOneInput = permutation !== "1";
  // A following OR with 255 supplies this byte regardless of the input.
  const opaque = (byte: MappedByte) => !byte.keep && onlyOr && byte.flip === 255;
  const order = previous.map((byte, i) => {
    if (byte.keep || fromOneInput && opaque(byte)) return byte.source;
    if (permutation === "shuffle") return i;
    return permutation === "swizzle" ? 255 : i + 16;
  });
  // The fixed single-input shuffle picks an in-range byte at every lane.
  // Clear the constant lanes that an OR cannot supply on its own.
  const keep = previous.map(byte => permutation === "shuffle" && !opaque(byte) ? byte.keep : byte.keep || 255);
  const flip = previous.map(byte => fromOneInput || byte.keep ? byte.flip : 0);
  const shuffle = order.some((source, i) => source !== i);
  const mask = keep.some(bits => bits !== 255);
  const mix = flip.some(Boolean);
  if (Number(shuffle) + Number(mask) + Number(mix) >= operations) return { bytes: previous };
  const fill = permutation === "shuffle" ? identityBytes.map(() => 0) : constant;
  const emit = (input: number) => {
    let result = !shuffle ? input : permutation === "swizzle" ? m.i8x16.swizzle(input, m.v128.const(order))
      : m.i8x16.shuffle(input, m.v128.const(fill), order);
    if (mask) result = m.v128.and(result, m.v128.const(keep));
    if (mix) result = onlyOr ? m.v128.or(result, m.v128.const(flip)) : m.v128.xor(result, m.v128.const(flip));
    return result;
  };
  return { bytes: previous, emit };
}

/** Compose pointwise byte maps after the caller has checked every access. */
export function byteMapChain(m: b.Module, values: readonly number[], permutation: ByteMapPermutation): ByteMap | undefined {
  return analyzeByteMap(m, values, permutation);
}

/** Fuse byte routing and constant bit masks around a single vector value. */
export function foldByteMap(m: b.Module, expr: number): number {
  const op = b.getExpressionInfo(expr);
  if (op.id !== b.SIMDShuffleId && (op.id !== b.BinaryId ||
      !byteMapBinary.has((op as b.BinaryInfo).op))) return expr;
  let input = 0;
  let local: number | undefined;
  // A strict swizzle uses one table. Materializing constant lanes with a
  // second shuffle operand can cost more than a swizzle and a bitwise op.
  const permutation = process.env["AS_SIMD_PERMUTATIONS"] === "shuffle" ? "1" : "swizzle";
  const map = analyzeByteMap(m, [expr], permutation, value => {
    // A second operand may read the same local, including a tee already
    // evaluated in the first operand. Never merge loads or calls.
    if (b.getExpressionType(value) !== b.v128) return;
    const node = b.getExpressionInfo(value);
    if (input && (node.id !== b.LocalGetId || (node as b.LocalGetInfo).index !== local)) return;
    if (!input) {
      input = value;
      if (node.id === b.LocalGetId) local = (node as b.LocalGetInfo).index;
      if (node.id === b.LocalSetId) {
        const store = node as b.LocalSetInfo;
        if (store.isTee) local = store.index;
      }
    }
    return identityBytes;
  });
  if (!map?.emit || !input) return expr;
  const result = map.emit(input);
  // A constant result still evaluates the original vector expression.
  return map.bytes.every(byte => byte.keep === 0) && b.getExpressionId(input) !== b.LocalGetId ?
    m.block(null, [m.drop(input), result], b.v128) : result;
}

export function byteReplication(bytes: readonly MappedByte[], start: number) {
  const lanes = bytes.slice(start, start + 8);
  const channel = [0, 1, 2, 3].find(channel =>
    lanes.every(({ source, keep }, i) => !keep || source === start + (i & 4) + channel));
  const keep = lanes.reduce((mask, byte, i) => mask | BigInt(byte.keep) << BigInt(i * 8), 0n);
  if (channel === undefined || !keep) return;
  const flip = lanes.reduce((mask, byte, i) => mask | BigInt(byte.flip) << BigInt(i * 8), 0n);
  const repeated = (keep >> 32n) === (keep & 0xffffffffn) &&
    lanes.every(({ keep }) => keep === 0 || keep === 255);
  // Each 32-bit field's product fits in 32 bits. Equal whole-byte
  // masks can be encoded in the multiplier itself.
  const multiplier = repeated ? keep & 0x01010101n : 0x01010101n;
  return { channel, multiplier, keep, flip, repeated };
}

/** Replicate one input byte per 32-bit record with a packed multiply. */
export function replicatedByteWords(m: b.Module, bytes: readonly MappedByte[]) {
  const words: ((input: number) => number)[] = [];
  for (const start of [0, 8]) {
    const plan = byteReplication(bytes, start);
    if (!plan) return;
    const { channel, keep, flip, multiplier, repeated } = plan;
    words.push(input => {
      const shifted = channel ? m.i64.shr_u(input, m.i64.const(channel * 8)) : input;
      let result = m.i64.mul(m.i64.and(shifted, m.i64.const(0x000000ff000000ffn)), m.i64.const(multiplier));
      if (!repeated) result = m.i64.and(result, m.i64.const(BigInt.asIntN(64, keep)));
      if (flip) result = m.i64.xor(result, m.i64.const(BigInt.asIntN(64, flip)));
      return result;
    });
  }
  return words;
}

function expandedBytes(m: b.Module, expr: number): number[] | undefined {
  const bytes = literalByteVector(m, expr);
  if (bytes) return Array.from({ length: 16 }, (_, i) => bytes[i % bytes.length]);
  for (const width of [16, 32] as const) {
    const splat = integerSplat(m, expr, width);
    if (splat !== undefined)
      return Array.from({ length: 16 }, (_, i) => (splat >>> (i % (width / 8) * 8)) & 255);
  }
  return;
}
