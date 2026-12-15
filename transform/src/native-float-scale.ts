import b from "assemblyscript/binaryen";
import { appendExponentScale, floatSignFlip, unscaled, type ExponentScale, type FloatPrecision } from "./float-scale.js";

function node<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  const info = b.getExpressionInfo(expr);
  return info.id === id ? info as T : undefined;
}

const local = (expr: number) => node<b.LocalGetInfo>(expr, b.LocalGetId)?.index;
const families = {
  f32: { mul: b.MulVecF32x4, div: b.DivVecF32x4, abs: b.AbsVecF32x4, neg: b.NegVecF32x4, splat: b.SplatVecF32x4 },
  f64: { mul: b.MulVecF64x2, div: b.DivVecF64x2, abs: b.AbsVecF64x2, neg: b.NegVecF64x2, splat: b.SplatVecF64x2 },
};

function uniformFactor(m: b.Module, expr: number, type: FloatPrecision): number | undefined {
  const global = node<b.GlobalGetInfo>(expr, b.GlobalGetId);
  if (global) {
    const info = b.getGlobalInfo(m.getGlobal(global.name));
    if (info.mutable || !info.init) return;
    expr = info.init;
  }
  const splat = node<b.UnaryInfo>(expr, b.UnaryId);
  if (splat?.op === families[type].splat) {
    const value = node<b.ConstInfo>(splat.value, b.ConstId)?.value;
    return typeof value === "number" ? value : undefined;
  }
  const bytes = node<b.ConstInfo>(expr, b.ConstId)?.value;
  if (!Array.isArray(bytes) || bytes.length !== 16) return;
  const data = new DataView(Uint8Array.from(bytes).buffer);
  const size = type === "f32" ? 4 : 8;
  const read = type === "f32" ? (offset: number) => data.getFloat32(offset, true) :
    (offset: number) => data.getFloat64(offset, true);
  const first = read(0);
  for (let i = size; i < 16; i += size) if (!Object.is(first, read(i))) return;
  return first;
}

type Match = { load: b.LoadInfo; scale: ExponentScale; original: (value: number) => number };

function scalingChain(m: b.Module, expr: number, type: FloatPrecision, depth = 0): Match | undefined {
  if (depth > 8) return;
  const load = node<b.LoadInfo>(expr, b.LoadId);
  if (load?.type === b.v128 && load.bytes === 16 && !load.offset && !load.isAtomic)
    return { load, scale: unscaled, original: value => value };

  const ops = families[type];
  const vector = type === "f32" ? m.f32x4 : m.f64x2;
  const unary = node<b.UnaryInfo>(expr, b.UnaryId);
  if (unary && (unary.op === ops.abs || unary.op === ops.neg)) {
    const inner = scalingChain(m, unary.value, type, depth + 1);
    if (!inner) return;
    const neg = unary.op === ops.neg;
    return {
      load: inner.load, scale: { ...inner.scale, sign: neg ? floatSignFlip[inner.scale.sign] : "clear" },
      original: value => (neg ? vector.neg : vector.abs)(inner.original(value)),
    };
  }

  const binary = node<b.BinaryInfo>(expr, b.BinaryId);
  if (!binary || (binary.op !== ops.mul && binary.op !== ops.div)) return;
  const divide = binary.op === ops.div;
  const right = uniformFactor(m, binary.right, type);
  const left = right === undefined && !divide ? uniformFactor(m, binary.left, type) : undefined;
  const factor = right ?? left;
  if (factor === undefined) return;
  const inner = scalingChain(m, right === undefined ? binary.right : binary.left, type, depth + 1);
  const scale = inner && appendExponentScale(inner.scale, type, factor, divide);
  if (!inner || !scale) return;
  return {
    load: inner.load, scale,
    original: value => right === undefined ? vector.mul(m.copyExpression(binary.left), inner.original(value)) :
      (divide ? vector.div : vector.mul)(inner.original(value), m.copyExpression(binary.right)),
  };
}

function advancedPointer(expr: number): number | undefined {
  const set = node<b.LocalSetInfo>(expr, b.LocalSetId);
  if (!set || set.isTee) return;
  const add = node<b.BinaryInfo>(set.value, b.BinaryId);
  return add?.op === b.AddInt32 && local(add.left) === set.index &&
    node<b.ConstInfo>(add.right, b.ConstId)?.value === 16 ? set.index : undefined;
}

/** Use integer exponent adjustments on tiles where every intermediate is normal. */
export function scheduleNativeFloatScale(
  m: b.Module, func: number, body: readonly number[], counter: number, saved: number, label: string, width: number,
  tunedF64Steps = 0, admission?: "probe" | "adaptive",
): number {
  if (body.length !== 3 || !m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes)) return 0;
  const store = node<b.StoreInfo>(body[0], b.StoreId);
  if (!store || store.bytes !== 16 || store.offset || store.isAtomic) return 0;
  const f32 = tunedF64Steps ? undefined : scalingChain(m, store.value, "f32");
  const match = f32 ?? scalingChain(m, store.value, "f64");
  if (!match || match.scale.steps < (tunedF64Steps || 2)) return 0;
  const src = local(match.load.ptr), dst = local(store.ptr);
  const a = advancedPointer(body[1]), c = advancedPointer(body[2]);
  if (src === undefined || dst === undefined || src === dst || src === counter || dst === counter ||
      src === saved || dst === saved || a === c || ![a, c].includes(src) || ![a, c].includes(dst)) return 0;

  const raw = b as unknown as { _BinaryenFunctionAddVar(fn: number, type: number): number };
  const slot = (type: number) => raw._BinaryenFunctionAddVar(func, type);
  const at = (index: number) => m.local.get(index, b.i32);
  const c32 = (value: number) => m.i32.const(value);
  const vector = f32 ? m.i32x4 : m.i64x2;
  const signMask = () => f32 ? vector.splat(c32(-0x80000000)) : vector.splat(m.i64.const(-0x8000000000000000n));
  const scaleMask = () => f32 ? vector.splat(c32(0x40000000)) : vector.splat(m.i64.const(0x4000000000000000n));
  const { shift, sign } = match.scale;
  const bias = () => f32 ? vector.splat(c32(shift * 0x800000)) : vector.splat(m.i64.const(BigInt(shift) << 52n));
  function scaled(x: number): number {
    const value = shift ? vector.add(x, bias()) : x;
    if (sign === "flip") return m.v128.xor(value, signMask());
    if (sign === "clear") return m.v128.andnot(value, signMask());
    if (sign === "set") return m.v128.or(value, signMask());
    return value;
  }
  const words = Array.from({ length: width }, () => slot(b.v128));
  const word = (i: number) => m.local.get(words[i], b.v128);
  const gather = words.map((index, i) => m.local.set(index, m.v128.load(i * 16, match.load.align, at(src))));
  const eligible = words.map((_, i) => m.v128.xor(word(i), vector.shl(word(i), c32(1)))).reduce(m.v128.and);
  const all = m.i32.eqz(m.v128.any_true(m.v128.andnot(scaleMask(), eligible)));
  const output = (apply: (x: number) => number) => m.block(null, words.map((_, i) =>
    m.v128.store(i * 16, store.align, at(dst), apply(word(i)))));
  const span = slot(b.i64), end = slot(b.i64);
  const last = (index: number) => m.i64.add(m.i64.extend_u(at(index)), m.local.get(span, b.i64));
  const fits = (index: number) => m.i64.le_u(last(index), m.local.get(end, b.i64));
  // On the checked span, loading the full tile before its stores cannot
  // affect a later input or change the prefix committed before a trap.
  const safe = m.i32.and(m.i32.and(fits(src), fits(dst)),
    m.i32.or(m.i32.le_u(at(dst), at(src)), m.i64.le_u(last(src), m.i64.extend_u(at(dst)))));
  const advance = (index: number) => m.local.set(index, m.i32.add(at(index), c32(width * 16)));
  const enough = () => m.i32.ge_u(at(counter), c32(width));
  const slow = output(match.original);
  const done = label + "-done";
  const lastMiss = admission === "adaptive" ? slot(b.i32) : undefined;
  // A failed tile has not written anything when we hand it to the original
  // schedule. Remember its counter value only on the cold path.
  const exceptional = lastMiss === undefined ? slow : m.block(null, [
    m.br(done, m.i32.eq(at(lastMiss), m.i32.add(at(counter), c32(width)))),
    m.local.set(lastMiss, at(counter)), slow,
  ]);
  const loop = m.loop(label, m.block(null, [
    ...gather, m.if(all, output(scaled), exceptional),
    advance(src), advance(dst), m.local.set(counter, m.i32.sub(at(counter), c32(width))),
    m.br(label, enough()),
  ]));
  let selected = lastMiss === undefined ? loop : m.block(done, [m.local.set(lastMiss, c32(0)), loop]);
  if (admission) {
    // Use GP words for the once-per-span probe. The SIMD loop still checks
    // every tile. Probe loads are behind the full-span memory guard.
    const sample = slot(b.i32), lo = slot(b.i64), hi = slot(b.i64);
    const mask = () => m.i64.const(f32 ? 0x4000000040000000n : 0x4000000000000000n);
    const flags = (word: number) => m.i64.xor(m.local.get(word, b.i64), m.i64.shl(m.local.get(word, b.i64), m.i64.const(1)));
    const probe = (offset: number) => m.block(null, [
      m.local.set(sample, m.i32.add(at(src), offset)),
      m.local.set(lo, m.i64.load(0, 1, at(sample))),
      m.local.set(hi, m.i64.load(8, 1, at(sample))),
      m.i64.eq(m.i64.and(m.i64.and(flags(lo), flags(hi)), mask()), mask()),
    ], b.i32);
    const quarter = () => m.i32.shl(m.i32.shr_u(at(counter), c32(2)), c32(4));
    const samples = [probe(c32(0)), ...[1, 2, 3].map(i => probe(m.i32.mul(m.i32.add(quarter(), c32(16)), c32(i)))),
      probe(m.i32.shl(m.i32.sub(at(counter), c32(1)), c32(4)))];
    selected = m.if(m.i32.ge_u(samples.reduce(m.i32.add), c32(4)), selected);
  }
  return m.if(admission ? m.i32.ge_u(at(counter), c32(64)) : enough(), m.block(null, [
    m.local.set(span, m.i64.shl(m.i64.extend_u(at(counter)), m.i64.const(4))),
    m.local.set(end, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
    m.if(safe, selected),
  ]));
}
