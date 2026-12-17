import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { readFirLoad } from "./fir-stream.js";
import { integerSplat } from "./integer-splat.js";
import type { FirDotProfile } from "./target.js";

const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };

function firTaps(m: b.Module, expr: number) {
  const shift = b.getExpressionInfo(expr) as b.SIMDShiftInfo;
  const rounded = shift.id === b.SIMDShiftId && shift.op === b.ShrSVecI32x4;
  if (rounded) {
    const amount = b.getExpressionInfo(shift.shift) as b.ConstInfo;
    if (amount.id !== b.ConstId || typeof amount.value !== "number") return;
    expr = shift.vec;
  }

  let source: number | undefined;
  let bias = 0;
  let budget = 96;
  let reads = 0;
  const weights = new Map<number, number>();
  function collect(value: number, scale: number): boolean {
    if (--budget < 0) return false;
    const load = readFirLoad(value);
    if (load) {
      if (load.op !== b.Load16x4SVec128 || source !== undefined && load.base !== source) return false;
      source = load.base;
      reads++;
      weights.set(load.offset, ((weights.get(load.offset) ?? 0) + scale) | 0);
      return true;
    }
    const literal = integerSplat(m, value, 32);
    if (literal !== undefined) {
      bias = (bias + Math.imul(literal, scale)) | 0;
      return true;
    }
    if (b.getExpressionId(value) === b.UnaryId) {
      const unary = b.getExpressionInfo(value) as b.UnaryInfo;
      return unary.op === b.NegVecI32x4 && collect(unary.value, -scale | 0);
    }
    if (b.getExpressionId(value) === b.SIMDShiftId) {
      const shifted = b.getExpressionInfo(value) as b.SIMDShiftInfo;
      const distance = b.getExpressionInfo(shifted.shift) as b.ConstInfo;
      return shifted.op === b.ShlVecI32x4 && distance.id === b.ConstId &&
        typeof distance.value === "number" && collect(shifted.vec, scale << distance.value);
    }
    const node = b.getExpressionInfo(value) as b.BinaryInfo;
    if (node.id !== b.BinaryId) return false;
    if (node.op === b.AddVecI32x4 || node.op === b.SubVecI32x4)
      return collect(node.left, scale) && collect(node.right, node.op === b.AddVecI32x4 ? scale : -scale | 0);
    if (node.op !== b.MulVecI32x4) return false;
    const right = integerSplat(m, node.right, 32);
    if (right !== undefined) return collect(node.left, Math.imul(scale, right));
    const left = integerSplat(m, node.left, 32);
    return left !== undefined && collect(node.right, Math.imul(scale, left));
  }

  if (!collect(expr, 1) || source === undefined || reads < 3 || weights.size > 16) return;
  const taps = [...weights].sort(([x], [y]) => x - y);
  if (taps.some(([, weight]) => weight < -32768 || weight > 32767)) return;
  const first = taps[0][0], last = taps.at(-1)![0];
  if (taps.some(([offset], i) => offset !== first + 2 * i)) return;
  return { source, first, last, taps, bias, shift: rounded ? shift.shift : undefined };
}

/** Pack two signed taps per output lane and keep their input vectors live. */
export function dotFirLoads(m: b.Module, func: number, body: readonly number[], count: number, saved: number, label: string,
  profile: FirDotProfile): number {
  if (body.length !== 3 || !m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes | b.Features.SharedEverything))
    return 0;
  const store = b.getExpressionInfo(body[0]) as b.StoreInfo;
  if (store.id !== b.StoreId || store.isAtomic || store.bytes !== 16 || store.offset) return 0;
  const dst = local(store.ptr);
  if (dst === undefined) return 0;
  const filter = firTaps(m, store.value);
  if (!filter) return 0;
  const { source, first, last, taps, bias, shift } = filter;
  let schedule = profile;
  if (profile === "v8" || profile === "jsc" || profile === "wago") {
    // Sparse weights may be cheaper after coefficient factoring. Keep the
    // tuned schedules on the dense filter shapes measured in the corpus.
    if (taps.some(([, weight]) => weight === 0)) return 0;
    const antisymmetric = taps.length === 8 && shift === undefined && bias === 0 &&
      taps.every(([, weight], index) => weight === -taps[taps.length - 1 - index][1]);
    const symmetric = profile === "wago" && taps.length === 7 && shift !== undefined &&
      taps.every(([, weight], index) => weight === taps[taps.length - 1 - index][1]);
    if (!antisymmetric && !symmetric) return 0;
    schedule = profile === "jsc" ? "zip2" : "split4";
  }
  if (new Set([source, dst, count, saved]).size !== 4) return 0;
  const stepsByCursor = new Map<number, number>();
  for (const expr of body.slice(1)) {
    const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
    if (set.id !== b.LocalSetId || set.isTee || stepsByCursor.has(set.index)) return 0;
    const add = binary(set.value, b.AddInt32);
    if (!add || local(add.left) !== set.index) return 0;
    if (set.index === source && constant(add.right, 8)) stepsByCursor.set(source, 8);
    else if (set.index === dst && constant(add.right, 16)) stepsByCursor.set(dst, 16);
    else return 0;
  }

  const i = m.i32, l = m.i64, v = m.i32x4;
  const at = (slot: number) => m.local.get(slot, b.i32);
  const alloc = (type: number) => raw._BinaryenFunctionAddVar(func, type);
  const readSlot = (slot: number) => m.local.get(slot, b.v128);
  const wide = (slot: number) => l.extend_u(at(slot));
  const width = schedule.endsWith("4") ? 4 : 2;
  const split = schedule.startsWith("split");
  const tiles = width / 2;
  const needed = Math.ceil((8 * (width - 1) + last - first + 8) / 16);
  if (first + (needed - 1) * 16 > 0xffffffff) return 0;
  // Leave enough original iterations that the last full vector load
  // ends inside the already proven source span.
  const tail = Math.max(1, Math.ceil((needed * 16 - (8 * (width - 1) + last - first + 8)) / 8));
  const required = width + tail;
  const carry = needed - tiles;
  const slots = Array.from({ length: needed }, () => alloc(b.v128));
  const load = (index: number) => m.local.set(slots[index], m.v128.load(first + index * 16, 1, at(source)));
  const seed = slots.slice(0, carry).map((_, index) => load(index));
  const steps = slots.slice(carry).map((_, index) => load(carry + index));
  const splat = (n: number) => v.splat(i.const(n));

  function shuffle(indices: number[]): number {
    const start = Math.floor(indices[0] / 16);
    const low = readSlot(slots[start]);
    return indices.every((byte, index) => byte === start * 16 + index) ? low :
      m.i8x16.shuffle(low, readSlot(slots[start + 1] ?? slots[start]), indices.map(byte => byte - start * 16));
  }

  function dot(input: number, position: number): number {
    const products: number[] = [];
    for (let tap = 0; tap < taps.length; tap += 2) {
      const [offset, a] = taps[tap], [next, b] = taps[tap + 1] ?? [offset, 0];
      const mask = Array.from({ length: 16 }, (_, byte) =>
        input + position + ((byte & 2 ? next : offset) - first) + (byte >> 2) * (split ? 4 : 2) + (byte & 1));
      // An odd final tap duplicates its partner's input with weight zero.
      // That keeps the load extent identical to the original loop.
      products.push(v.dot_i16x8_s(shuffle(mask), splat((a & 65535) | (b << 16))));
    }
    // Keep independent dot products available to the backend.
    while (products.length > 1) {
      const a = products.shift()!, b = products.shift()!;
      products.push(v.add(a, b));
    }
    let result = products[0];
    if (bias) result = v.add(result, splat(bias));
    if (shift !== undefined) result = v.shr_s(result, m.copyExpression(shift));
    return result;
  }

  if (split) {
    for (let tile = 0; tile < tiles; ++tile) {
      const even = alloc(b.v128), odd = alloc(b.v128);
      steps.push(m.local.set(even, dot(tile * 16, 0)), m.local.set(odd, dot(tile * 16, 2)));
      const lanes = (start: number) => Array.from({ length: 16 }, (_, byte) =>
        start + (byte >> 3) * 4 + (byte & 4 ? 16 : 0) + (byte & 3));
      for (let half = 0; half < 2; ++half)
        steps.push(m.v128.store(tile * 32 + half * 16, store.align, at(dst),
          m.i8x16.shuffle(readSlot(even), readSlot(odd), lanes(half * 8))));
    }
  } else {
    for (let output = 0; output < width; ++output)
      steps.push(m.v128.store(output * 16, store.align, at(dst), dot(output * 8, 0)));
  }

  const loop = label + "-as-simd-fir-dot";
  for (let index = 0; index < carry; ++index)
    steps.push(m.local.set(slots[index], readSlot(slots[tiles + index])));
  steps.push(m.local.set(source, i.add(at(source), i.const(8 * width))),
    m.local.set(dst, i.add(at(dst), i.const(16 * width))),
    m.local.set(count, i.sub(at(count), i.const(width))),
    m.br(loop, i.ge_u(at(count), i.const(required))));

  const extent = alloc(b.i64), destination = alloc(b.i64), limit = alloc(b.i64);
  const getLimit = () => m.local.get(limit, b.i64);
  const readEnd = () => m.local.get(extent, b.i64), writeEnd = () => m.local.get(destination, b.i64);
  const safe = i.and(i.and(l.le_u(readEnd(), getLimit()), l.le_u(writeEnd(), getLimit())),
    i.or(l.le_u(readEnd(), wide(dst)), l.le_u(writeEnd(), l.add(wide(source), l.const(first)))));
  return m.if(i.ge_u(at(count), i.const(32)), m.block(null, [
    m.local.set(extent, l.add(wide(source), l.add(l.shl(l.extend_u(i.sub(at(count), i.const(1))), l.const(3)),
      l.const(last + 8)))),
    m.local.set(destination, l.add(wide(dst), l.shl(wide(count), l.const(4)))),
    m.local.set(limit, l.shl(l.extend_u(m.memory.size()), l.const(16))),
    m.if(safe, m.block(null, [...seed, m.loop(loop, m.block(null, steps))])),
  ]));
}
