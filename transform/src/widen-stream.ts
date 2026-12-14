import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
import { fuseWidenedArithmetic } from "./widened-arithmetic.js";

const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
};

function node<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}

const local = (expr: number) => node<b.LocalGetInfo>(expr, b.LocalGetId)?.index;
const literal = (expr: number) => node<b.ConstInfo>(expr, b.ConstId)?.value;

const widen = new Map<number, (m: b.Module, input: number, high: boolean) => number>([
  [b.Load8x8UVec128, (m, v, high) => high ? m.i16x8.extend_high_i8x16_u(v) : m.i16x8.extend_low_i8x16_u(v)],
  [b.Load8x8SVec128, (m, v, high) => high ? m.i16x8.extend_high_i8x16_s(v) : m.i16x8.extend_low_i8x16_s(v)],
  [b.Load16x4UVec128, (m, v, high) => high ? m.i32x4.extend_high_i16x8_u(v) : m.i32x4.extend_low_i16x8_u(v)],
  [b.Load16x4SVec128, (m, v, high) => high ? m.i32x4.extend_high_i16x8_s(v) : m.i32x4.extend_low_i16x8_s(v)],
  [b.Load32x2UVec128, (m, v, high) => high ? m.i64x2.extend_high_i32x4_u(v) : m.i64x2.extend_low_i32x4_u(v)],
  [b.Load32x2SVec128, (m, v, high) => high ? m.i64x2.extend_high_i32x4_s(v) : m.i64x2.extend_low_i32x4_s(v)],
]);

class WideningInput extends ExpressionRewriter {
  private readonly loads: b.SIMDLoadInfo[] = [];
  private budget = 48;
  private valid = true;

  constructor(module: b.Module, private readonly replacement?: (load: b.SIMDLoadInfo) => number) {
    super(module);
  }

  match(value: number): b.SIMDLoadInfo[] | undefined {
    this.visit(value);
    return this.valid && this.loads.length ? this.loads : undefined;
  }

  replace(value: number): number {
    return this.visit(this.module.copyExpression(value));
  }

  protected visit(expr: number): number {
    if (!this.valid) return expr;
    const id = b.getExpressionId(expr);
    const type = b.getExpressionType(expr);
    if (id === b.SIMDLoadId && type === b.v128 && this.loads.length < 3) {
      const load = b.getExpressionInfo(expr) as b.SIMDLoadInfo;
      if (widen.has(load.op) && local(load.ptr) !== undefined) {
        this.loads.push(load);
        return this.replacement?.(load) ?? expr;
      }
    }
    if (--this.budget < 0) {
      this.valid = false;
      return expr;
    }
    if (id === b.ConstId || id === b.LocalGetId && type === b.v128) return expr;
    if (type === b.v128 && (id === b.UnaryId || id === b.BinaryId ||
        id === b.SIMDShuffleId || id === b.SIMDShiftId || id === b.SIMDTernaryId ||
        id === b.LocalSetId && (b.getExpressionInfo(expr) as b.LocalSetInfo).isTee)) return super.visit(expr);
    this.valid = false;
    return expr;
  }

  protected rewrite(expr: number): number {
    return this.replacement && b.getExpressionId(expr) === b.BinaryId &&
      process.env["AS_SIMD_WIDEN_MULTIPLY"] !== "0" ? fuseWidenedArithmetic(this.module, expr) : expr;
  }
}

const loadKey = (load: b.SIMDLoadInfo) => `${local(load.ptr)}:${load.offset >>> 0}`;

function repeatedByte(value: number) {
  const or = node<b.BinaryInfo>(value, b.BinaryId);
  if (or?.op !== b.OrVec128) return;
  const left = node<b.SIMDShiftInfo>(or.left, b.SIMDShiftId);
  const right = node<b.SIMDShiftInfo>(or.right, b.SIMDShiftId);
  if (left?.op !== b.ShlVecI16x8 || right?.op !== b.ShrUVecI16x8) return;
  const tee = node<b.LocalSetInfo>(left.vec, b.LocalSetId);
  if (!tee?.isTee || local(right.vec) !== tee.index ||
      node<b.SIMDLoadInfo>(tee.value, b.SIMDLoadId)?.op !== b.Load8x8UVec128) return;
  const shift = literal(left.shift);
  if (typeof shift !== "number" || shift < 1 || shift > 7 || literal(right.shift) !== 8 - shift) return;
  return { slot: tee.index, shift: 8 - shift };
}

/** Share one 16-byte load between two adjacent widening iterations. */
export function scheduleWideningStream(
  m: b.Module, func: number, body: number[], count: number, savedCount: number, label: string,
  width: number, selection: "pairs" | "zip" | "repeat" | "jsc", maximumInputs: number,
): number {
  if (body.length < 3 || body.length > 5 || !m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes)) return 0;
  const store = node<b.StoreInfo>(body[0], b.StoreId);
  if (!store || store.isAtomic || store.bytes !== 16 || b.getExpressionType(store.value) !== b.v128) return 0;
  const loads = new WideningInput(m).match(store.value);
  const dst = local(store.ptr);
  if (!loads || loads.length > maximumInputs || dst === undefined || dst === count || dst === savedCount) return 0;
  const sources = new Set(loads.map(load => local(load.ptr)!));
  if ([...sources].some(index => index === dst || index === count || index === savedCount)) return 0;
  const repeated = selection !== "pairs" ? repeatedByte(store.value) : undefined;
  if (!repeated && (selection === "repeat" || selection === "jsc" && sources.size < 2)) return 0;
  const steps = new Map<number, number>();
  for (const expr of body.slice(1)) {
    const set = node<b.LocalSetInfo>(expr, b.LocalSetId);
    const add = set && node<b.BinaryInfo>(set.value, b.BinaryId);
    if (!set || set.isTee || steps.has(set.index) || add?.op !== b.AddInt32 || local(add.left) !== set.index) return 0;
    const step = literal(add.right);
    if (typeof step !== "number") return 0;
    steps.set(set.index, step);
  }
  if (steps.get(dst) !== 16 || steps.size !== sources.size + 1 ||
      [...sources].some(src => steps.get(src) !== 8)) return 0;
  const dstOffset = store.offset >>> 0;
  if (loads.some(load => (load.offset >>> 0) > 0xffffffff - width * 8) ||
      dstOffset > 0xffffffff - width * 16) return 0;

  const addVar = (type: b.Type) => raw._BinaryenFunctionAddVar(func, type);
  const inputs = new Map<string, { ptr: number; offset: number; align: number; packed: number }>();
  for (const load of loads) {
    const key = loadKey(load);
    if (!inputs.has(key)) inputs.set(key, {
      ptr: local(load.ptr)!, offset: load.offset >>> 0, align: load.align, packed: addVar(b.v128),
    });
  }
  const groups = addVar(b.i32);
  const spans = [...inputs.values()].map(input => ({ ...input, start: addVar(b.i64), end: addVar(b.i64) }));
  const targetStart = addVar(b.i64), targetEnd = addVar(b.i64), limit = addVar(b.i64);
  const read = (load: b.SIMDLoadInfo) => m.local.get(inputs.get(loadKey(load))!.packed, b.v128);
  const get = (index: number) => m.local.get(index, b.i32);
  const start = (index: number, offset: number) =>
    m.i64.add(m.i64.extend_u(get(index)), m.i64.const(offset));
  const end = (index: number, shift: number) =>
    m.i64.add(m.local.get(index, b.i64), m.i64.shl(m.i64.extend_u(get(count)), m.i64.const(shift)));
  const fits = (index: number) => m.i64.le_u(m.local.get(index, b.i64), m.local.get(limit, b.i64));
  const before = (a: number, d: number) => m.i64.le_u(m.local.get(a, b.i64), m.local.get(d, b.i64));

  const schedule: number[] = [];
  for (let i = 0; i < width; i += 2) {
    for (const input of inputs.values())
      schedule.push(m.local.set(input.packed, m.v128.load(input.offset + i * 8, input.align, get(input.ptr))));
    for (const high of [false, true]) {
      const extend = (load: b.SIMDLoadInfo) => widen.get(load.op)!(m, read(load), high);
      let value: number;
      if (repeated) {
        const mask = Array.from({ length: 16 }, (_, lane) => (high ? 8 : 0) + (lane >> 1) + (lane & 1) * 16);
        // Keep the original assignment if the widening local is live out.
        value = m.block(null, [
          m.local.set(repeated.slot, extend(loads[0])),
          m.i16x8.shr_u(m.i8x16.shuffle(read(loads[0]), read(loads[0]), mask), m.i32.const(repeated.shift)),
        ], b.v128);
      } else value = new WideningInput(m, extend).replace(store.value);
      schedule.push(m.v128.store(dstOffset + (i + Number(high)) * 16, store.align, get(dst), value));
    }
  }
  const valid = spans.reduce((ok, input) => m.i32.and(m.i32.and(fits(input.end), ok),
    m.i32.or(before(input.end, targetStart), before(targetEnd, input.start))), fits(targetEnd));
  return m.if(m.i32.ge_u(get(count), m.i32.const(width * 4)), m.block(null, [
    ...spans.map(input => m.local.set(input.start, start(input.ptr, input.offset))),
    m.local.set(targetStart, start(dst, dstOffset)),
    ...spans.map(input => m.local.set(input.end, end(input.start, 3))),
    m.local.set(targetEnd, end(targetStart, 4)),
    m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
    m.if(valid, m.block(null, [
      m.local.set(groups, m.i32.shr_u(get(count), m.i32.const(Math.log2(width)))),
      m.local.set(count, m.i32.and(get(count), m.i32.const(width - 1))),
      m.loop(label, m.block(null, [
        ...schedule,
        ...[...sources].map(src => m.local.set(src, m.i32.add(get(src), m.i32.const(width * 8)))),
        m.local.set(dst, m.i32.add(get(dst), m.i32.const(width * 16))),
        m.br(label, m.local.tee(groups, m.i32.sub(get(groups), m.i32.const(1)), b.i32)),
      ])),
    ])),
  ]));
}
