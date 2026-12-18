import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { factorWeightedSum } from "./native-integer-affine.js";
import { simdTarget } from "./target.js";
import { ExpressionRewriter } from "./visitor.js";

const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };
const wideningLoads = new Map<number, "load8x8_s" | "load8x8_u" | "load16x4_s" | "load16x4_u" | "load32x2_s" | "load32x2_u">([
  [b.Load8x8SVec128, "load8x8_s"], [b.Load8x8UVec128, "load8x8_u"],
  [b.Load16x4SVec128, "load16x4_s"], [b.Load16x4UVec128, "load16x4_u"],
  [b.Load32x2SVec128, "load32x2_s"], [b.Load32x2UVec128, "load32x2_u"],
] as const);
type Load = { base: number; offset: number; op: number; bytes: number };

export function readFirLoad(expr: number): Load | undefined {
  const node = b.getExpressionInfo(expr);
  if (node.id !== b.LoadId && node.id !== b.SIMDLoadId) return;
  const load = node as b.LoadInfo | b.SIMDLoadInfo;
  if (node.id === b.LoadId && ((load as b.LoadInfo).isAtomic || (load as b.LoadInfo).bytes !== 16 ||
      load.type !== b.v128)) return;
  const op = node.id === b.SIMDLoadId ? (load as b.SIMDLoadInfo).op : -1;
  if (op >= 0 && !wideningLoads.has(op)) return;
  const add = binary(load.ptr, b.AddInt32);
  const base = local(add?.left ?? load.ptr);
  const delta = add && b.getExpressionInfo(add.right) as b.ConstInfo;
  if (base === undefined || (delta && (delta.id !== b.ConstId || typeof delta.value !== "number" || delta.value < 0))) return;
  const offset = (load.offset >>> 0) + (delta ? Number(delta.value) : 0);
  if (offset < 0 || offset > 0xffffffff - 16) return;
  return { base, offset, op, bytes: op >= 0 ? 8 : 16 };
}

class FilterLoads extends ExpressionRewriter {
  readonly loads: Load[] = [];
  products = 0;
  valid = true;
  private budget = 128;

  collect(expr: number): void {
    this.visit(expr);
  }

  replace(expr: number, use: (load: Load) => number): number {
    this.use = use;
    this.budget = 128;
    return this.visit(this.module.copyExpression(expr));
  }

  private use?: (load: Load) => number;

  protected visit(expr: number): number {
    if (!this.valid || --this.budget < 0) {
      this.valid = false;
      return expr;
    }
    const id = b.getExpressionId(expr);
    if (id === b.LoadId || id === b.SIMDLoadId) {
      const load = readFirLoad(expr);
      if (load) {
        if (this.use) return this.use(load);
        this.loads.push(load);
        return expr;
      }
    }
    if (id === b.ConstId || (id === b.LocalGetId && b.getExpressionType(expr) === b.v128)) return expr;
    if (id === b.BinaryId) {
      const { op } = b.getExpressionInfo(expr) as b.BinaryInfo;
      if (op === b.MulVecI16x8 || op === b.MulVecI32x4 || op === b.MulVecI64x2) this.products++;
    }
    if (b.getExpressionType(expr) === b.v128 && (id === b.BinaryId || id === b.UnaryId || id === b.SIMDShiftId))
      return super.visit(expr);
    this.valid = false;
    return expr;
  }

  protected rewrite(expr: number): number { return expr; }
}

class RollingWeights extends ExpressionRewriter {
  constructor(m: b.Module, private readonly laneWeightsOnly: boolean) {
    super(m);
  }

  fold(expr: number): number {
    return this.visit(expr);
  }

  protected visit(expr: number): number {
    // Group the whole sum before looking at smaller subexpressions.
    const folded = factorWeightedSum(this.module, expr, this.laneWeightsOnly);
    return folded === expr ? super.visit(expr) : folded;
  }

  protected rewrite(expr: number): number { return expr; }
}

export function firRollingWeightMode(): "all" | "lanes" | undefined {
  if (process.env["AS_SIMD_FACTOR_WEIGHTED_SUMS"] === "0") return;
  const setting = process.env["AS_SIMD_FIR_ROLLING_WEIGHTS"];
  if (setting !== undefined) return setting === "1" || setting === "all" ? "all" : setting === "lanes" ? "lanes" : undefined;
  if (process.env["AS_SIMD_ENGINE"] === undefined) return "lanes";
  return;
}

/** Let Binaryen propagate invariant coefficients before the FIR matcher
 * sees a full-width vector filter with multiple weighted taps. */
export function exposeFirWeights(m: b.Module): void {
  class FirFunctions extends ExpressionRewriter {
    readonly functions = new Set<number>();
    private loopDepth = 0;

    protected visit(expr: number): number {
      if (!expr || this.functions.has(this.currentFunction)) return expr;
      const id = b.getExpressionId(expr);
      if (this.loopDepth && id === b.StoreId) {
        const store = b.getExpressionInfo(expr) as b.StoreInfo;
        if (store.bytes !== 16 || store.isAtomic || store.offset || local(store.ptr) === undefined) return expr;
        const filter = new FilterLoads(this.module);
        filter.collect(store.value);
        if (filter.valid && filter.products >= 4 && filter.loads.length >= 4 &&
            filter.loads.every(load => load.op === -1 && load.base === filter.loads[0].base))
          this.functions.add(this.currentFunction);
        return expr;
      }
      if (id !== b.LoopId) return super.visit(expr);
      this.loopDepth++;
      const result = super.visit(expr);
      this.loopDepth--;
      return result;
    }

    protected rewrite(expr: number): number { return expr; }
  }
  if (!m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes | b.Features.SharedEverything)) return;
  const firs = new FirFunctions(m);
  firs.run();
  for (const func of firs.functions) m.runPassesOnFunction(func, ["precompute-propagate", "simplify-locals", "vacuum"]);
}

const key = (op: number, offset: number) => `${op}:${offset}`;

/** Carry already loaded taps between groups of a single-source FIR. */
export function rollFirLoads(m: b.Module, func: number, body: readonly number[], count: number, saved: number, label: string,
  width: number): number {
  if (body.length !== 3 || !m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes | b.Features.SharedEverything))
    return 0;
  const store = b.getExpressionInfo(body[0]) as b.StoreInfo;
  if (store.id !== b.StoreId || store.bytes !== 16 || store.offset || store.isAtomic) return 0;
  const dst = local(store.ptr);
  const filter = new FilterLoads(m);
  filter.collect(store.value);
  const src = filter.loads[0]?.base;
  if (!filter.valid || filter.products < 2 || dst === undefined || src === undefined || src === dst ||
      src === count || dst === count || src === saved || dst === saved || filter.loads.some(load => load.base !== src)) return 0;
  let stride = 0, advances = 0;
  for (const expr of body.slice(1)) {
    const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
    if (set.id !== b.LocalSetId || set.isTee) return 0;
    const increment = binary(set.value, b.AddInt32);
    if (!increment || local(increment.left) !== set.index) return 0;
    if (set.index === dst && constant(increment.right, 16)) advances++;
    else if (set.index === src && !stride) stride = constant(increment.right, 8) ? 8 : constant(increment.right, 16) ? 16 : 0;
    else return 0;
  }
  if (!stride || advances !== 1) return 0;
  const phases = new Map<string, Map<number, Load>>();
  for (const load of filter.loads) {
    const phase = key(load.op, load.offset % stride);
    let positions = phases.get(phase);
    if (!positions) {
      positions = new Map();
      phases.set(phase, positions);
    }
    positions.set(load.offset, load);
  }
  let runs = [...phases.values()].map(positions => [...positions.values()].sort((a, d) => a.offset - d.offset));
  const sparse = runs.some(run => run.some((load, i) => load.offset !== run[0].offset + i * stride));
  const carryOf = (run: Load[]) => (run[run.length - 1].offset - run[0].offset) / stride;
  const removedLoads = () => runs.reduce((n, run) => n + run.length - 1, 0);
  if (sparse) {
    if (process.env["AS_SIMD_SPARSE_FIR"] === "0") return 0;
    const engine = process.env["AS_SIMD_ENGINE"];
    if (process.env["AS_SIMD_ROLLING_FIR"] === undefined && simdTarget() === "x64" &&
        (engine === "jsc" || engine === "wago")) width = 4;
    // Keep nearby taps in one rolling interval even when it has holes.
    // Long gaps start another interval to bound live vectors and seed work.
    const intervals: Load[][] = [];
    for (const run of runs) {
      let interval: Load[] = [];
      for (const load of run) {
        if (!interval.length || load.offset - interval[0].offset > 6 * stride) {
          interval = [];
          intervals.push(interval);
        }
        interval.push(load);
      }
    }
    runs = intervals;
    if (removedLoads() < 3 || runs.reduce((n, run) => n + width + carryOf(run), 0) > 14) return 0;
  } else if (removedLoads() < 2) return 0;

  const at = (slot: number) => m.local.get(slot, b.i32);
  const i32 = m.i32, i64 = m.i64;
  const wide = (slot: number) => i64.extend_u(at(slot));
  const end = (start: number, rows: number, step: number, extra: number) =>
    i64.add(wide(start), i64.add(i64.mul(rows, i64.const(step)), i64.const(extra)));
  const srcEnd = raw._BinaryenFunctionAddVar(func, b.i64), dstEnd = raw._BinaryenFunctionAddVar(func, b.i64);
  const limit = raw._BinaryenFunctionAddVar(func, b.i64);
  const limitValue = () => m.local.get(limit, b.i64);
  const savedEnd = (slot: number) => m.local.get(slot, b.i64);
  const extent = Math.max(...filter.loads.map(load => load.offset + load.bytes));
  const start = Math.min(...filter.loads.map(load => load.offset));
  // At iteration j all earlier stores end at dst + j * 16. They must
  // leave the first read at src + j * stride + start untouched.
  // Since stride <= 16, the last iteration is the tightest check.
  const forwardSafe = process.env["AS_SIMD_FIR_FORWARD_OVERLAP"] === "0"
    ? i64.le_u(savedEnd(dstEnd), i64.add(wide(src), i64.const(start)))
    : stride === 16 && start === 0 ? i32.le_u(at(dst), at(src))
      : i64.le_u(i64.sub(savedEnd(dstEnd), i64.const(16)), i64.sub(savedEnd(srcEnd), i64.const(extent - start)));
  const safe = i32.and(i32.and(i64.le_u(savedEnd(srcEnd), limitValue()), i64.le_u(savedEnd(dstEnd), limitValue())),
    i32.or(forwardSafe, i64.le_u(savedEnd(srcEnd), wide(dst))));

  const seed: number[] = [], steps: number[] = [], rotate: number[] = [];
  const lanes = new Map<string, number[]>();
  const vector = (slot: number) => m.local.get(slot, b.v128);
  for (const run of runs) {
    const { offset, op } = run[0];
    const carry = carryOf(run);
    const slots = Array.from({ length: width + carry }, () => raw._BinaryenFunctionAddVar(func, b.v128));
    for (const [i, slot] of slots.entries()) {
      const address = offset + i * stride;
      const value = op === -1 ? m.v128.load(address, 1, at(src)) : m.v128[wideningLoads.get(op)!](address, 1, at(src));
      (i < carry ? seed : steps).push(m.local.set(slot, value));
    }
    for (const load of run) {
      const index = (load.offset - offset) / stride;
      lanes.set(key(op, load.offset), slots.slice(index, index + width));
    }
    for (let i = 0; i < carry; ++i) rotate.push(m.local.set(slots[i], vector(slots[width + i])));
  }
  const weightMode = firRollingWeightMode();
  const weights = weightMode ? new RollingWeights(m, weightMode === "lanes") : undefined;
  for (let i = 0; i < width; ++i) {
    // Factor only the guarded copy, whose inputs are already in locals.
    const value = filter.replace(store.value, load => vector(lanes.get(key(load.op, load.offset))![i]));
    steps.push(m.v128.store(16 * i, store.align, at(dst), weights ? weights.fold(value) : value));
  }
  const labelName = label + "-as-simd-fir-rolling";
  steps.push(...rotate,
    m.local.set(src, i32.add(at(src), i32.const(width * stride))),
    m.local.set(dst, i32.add(at(dst), i32.const(width * 16))),
    m.local.set(count, i32.sub(at(count), i32.const(width))),
    m.br(labelName, i32.gt_u(at(count), i32.const(width))));
  return m.if(i32.ge_u(at(count), i32.const(32)), m.block(null, [
    m.local.set(srcEnd, end(src, i64.extend_u(i32.sub(at(count), i32.const(1))), stride, extent)),
    m.local.set(dstEnd, end(dst, wide(count), 16, 0)),
    m.local.set(limit, i64.shl(i64.extend_u(m.memory.size()), i64.const(16))),
    m.if(safe, m.block(null, [...seed, m.loop(labelName, m.block(null, steps))])),
  ]));
}
