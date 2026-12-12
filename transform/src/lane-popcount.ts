import b from "assemblyscript/binaryen";
import { integerConstantValue } from "./swar.js";
import { vectorLoopExpressions } from "./loop-constants.js";
import { ExpressionRewriter } from "./visitor.js";
import { LocalReadCounts } from "./mixed-lanes.js";
import { simdTarget } from "./target.js";

type PopcountInput = { saved: number; source: number; wordLocal: number };

const raw = b as unknown as {
  _BinaryenFunctionAddVar(f: number, type: number): number;
  _BinaryenUnarySetValue(e: number, value: number): void;
  _BinaryenBlockSetChildAt(e: number, index: number, value: number): void;
};

function node<T extends b.ExpressionInfo>(expr: number, kind: number): T | undefined {
  return b.getExpressionId(expr) === kind ? b.getExpressionInfo(expr) as T : undefined;
}

/** Combine the low source words early to keep only one live across the high-word store. */
export class PackedPopcountSchedule extends ExpressionRewriter {
  rewrites = 0;

  run(): void {
    const sites = new Map<number, number>();
    class Stores extends ExpressionRewriter {
      protected rewrite(expr: number): number {
        const store = node<b.StoreInfo>(expr, b.StoreId);
        if (store?.bytes === 8 && node<b.UnaryInfo>(store.value, b.UnaryId)?.op === b.PopcntInt64)
          sites.set(this.currentFunction, (sites.get(this.currentFunction) ?? 0) + 1);
        return expr;
      }
    }
    new Stores(this.module).run();
    for (const [func, count] of sites) {
      if (count < 2) continue;
      this.module.runPassesOnFunction(func, ["simplify-locals", "merge-blocks", "vacuum"]);
      this.runFunction(func);
    }
  }

  protected rewrite(expr: number): number {
    const block = node<b.BlockInfo>(expr, b.BlockId);
    if (!block) return expr;
    const m = this.module;
    const { children } = block;
    for (let i = 0; i + 3 < children.length; i++) {
      const a = node<b.LocalSetInfo>(children[i], b.LocalSetId);
      const c = node<b.LocalSetInfo>(children[i + 1], b.LocalSetId);
      if (!a || !c || a.isTee || c.isTee || a.index === c.index) continue;
      const upper = node<b.StoreInfo>(children[i + 2], b.StoreId);
      const lower = node<b.StoreInfo>(children[i + 3], b.StoreId);
      if (!upper || !lower || upper.isAtomic || lower.isAtomic ||
          upper.bytes !== 8 || lower.bytes !== 8 || upper.offset !== lower.offset + 8 ||
          !sameAddress(upper.ptr, lower.ptr)) continue;
      const high = node<b.UnaryInfo>(upper.value, b.UnaryId);
      const low = node<b.UnaryInfo>(lower.value, b.UnaryId);
      if (high?.op !== b.PopcntInt64 || low?.op !== b.PopcntInt64) continue;
      const operation = node<b.BinaryInfo>(low.value, b.BinaryId);
      const highPair = node<b.BinaryInfo>(high.value, b.BinaryId);
      if (!operation || highPair?.op !== operation.op ||
          ![b.AndInt64, b.OrInt64, b.XorInt64].includes(operation.op)) continue;
      const first = node<b.LocalGetInfo>(operation.left, b.LocalGetId)?.index;
      const second = node<b.LocalGetInfo>(operation.right, b.LocalGetId)?.index;
      if (first !== a.index || second !== c.index) {
        if (first !== c.index || second !== a.index) continue;
      }
      if (!highWord(highPair.left, a.value) || !highWord(highPair.right, c.value)) {
        if (!highWord(highPair.right, a.value) || !highWord(highPair.left, c.value)) continue;
      }
      const reads = new LocalReadCounts(m);
      reads.scan(this.currentFunction);
      if (!reads.complete || reads.counts.get(a.index) !== 1 || reads.counts.get(c.index) !== 1) continue;
      const combine = operation.op === b.AndInt64 ? m.i64.and : operation.op === b.OrInt64 ? m.i64.or : m.i64.xor;
      raw._BinaryenBlockSetChildAt(expr, i, m.local.set(a.index, combine(a.value, c.value)));
      raw._BinaryenBlockSetChildAt(expr, i + 1, m.nop());
      raw._BinaryenUnarySetValue(lower.value, m.local.get(a.index, b.i64));
      this.rewrites++;
      i += 3;
    }
    return expr;
  }
}

function sameAddress(a: number, c: number): boolean {
  const first = node<b.LocalGetInfo>(a, b.LocalGetId);
  return first?.type === b.i32 && first.index === node<b.LocalGetInfo>(c, b.LocalGetId)?.index;
}

function highWord(upper: number, lower: number): boolean {
  const high = node<b.LoadInfo>(upper, b.LoadId);
  const low = node<b.LoadInfo>(lower, b.LoadId);
  return Boolean(high && low && high.type === b.i64 && low.type === b.i64 &&
    high.bytes === 8 && low.bytes === 8 && !high.isAtomic && !low.isAtomic &&
    high.offset === low.offset + 8 && sameAddress(high.ptr, low.ptr));
}

export function popcountLoadSchedule(speedBuild: boolean): "all" | "single" | "expose" | undefined {
  const setting = process.env["AS_SIMD_POPCOUNT_LOADS"];
  if (setting !== undefined) return setting === "1" ? "all" : setting === "expose" ? "expose" : undefined;
  if (!speedBuild || simdTarget() !== "x64") return;
  const engine = process.env["AS_SIMD_ENGINE"];
  if (engine === "wago") return "all";
  if (engine === "v8" || engine === "jsc") return "single";
  return undefined;
}

export function exposeLanePopcountInputs(m: b.Module): void {
  const functions = new Map<number, number>();
  class Sites extends ExpressionRewriter {
    protected rewrite(expr: number): number {
      if (b.getExpressionId(expr) !== b.UnaryId) return expr;
      const { op } = b.getExpressionInfo(expr) as b.UnaryInfo;
      const shape = op === b.PopcntVecI8x16 ? 1 :
        op === b.ExtAddPairwiseUVecI8x16ToI16x8 || op === b.ExtAddPairwiseSVecI8x16ToI16x8 ? 2 :
        op === b.ExtAddPairwiseUVecI16x8ToI32x4 || op === b.ExtAddPairwiseSVecI16x8ToI32x4 ? 4 : 0;
      if (shape) functions.set(this.currentFunction, (functions.get(this.currentFunction) ?? 0) | shape);
      return expr;
    }
  }
  new Sites(m).run();
  for (const [func, shape] of functions) {
    if (shape !== 7) continue;
    // Constant-propagate mode arguments from inlined bitmap kernels before
    // checking whether the population count has a direct memory input.
    m.runPassesOnFunction(func, ["ssa", "precompute-propagate", "simplify-locals", "dce", "vacuum"]);
    m.optimizeFunction(func);
  }
}

function lowWords(expr: number): boolean {
  const mask = b.getExpressionInfo(expr);
  if (mask.id === b.UnaryId) {
    const splat = mask as b.UnaryInfo;
    return splat.op === b.SplatVecI64x2 && integerConstantValue(splat.value, 64) === 0xffffffffn;
  }
  if (mask.id !== b.ConstId || mask.type !== b.v128) return false;
  return ((mask as b.ConstInfo).value as number[]).every((x, i) => x === ((i & 4) ? 0 : 255));
}

// Per-byte bit counts never exceed eight, so signed and unsigned pairwise
// additions produce identical halfword and word sums.
export function lanePopcount(m: b.Module, func: number, expr: number, inputs: Map<number, PopcountInput>,
  horizontal?: "swizzle" | "shuffle"): number {
  const mask = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (mask.op !== b.AndVec128) return expr;
  const sumExpr = lowWords(mask.right) ? mask.left : lowWords(mask.left) ? mask.right : 0;
  if (!sumExpr) return expr;
  const sum = b.getExpressionInfo(sumExpr) as b.BinaryInfo;
  if (sum.id !== b.BinaryId || sum.op !== b.AddVecI64x2) return expr;
  const down = b.getExpressionInfo(sum.right) as b.SIMDShiftInfo;
  const words = b.getExpressionInfo(sum.left) as b.LocalSetInfo;
  if (words.id !== b.LocalSetId || !words.isTee || down.id !== b.SIMDShiftId ||
      down.op !== b.ShrUVecI64x2 || integerConstantValue(down.shift, 32) !== 32n) return expr;
  const read = b.getExpressionInfo(down.vec) as b.LocalGetInfo;
  if (read.id !== b.LocalGetId || read.index !== words.index) return expr;
  const wordSum = b.getExpressionInfo(words.value) as b.UnaryInfo;
  if (wordSum.id !== b.UnaryId || ![b.ExtAddPairwiseUVecI16x8ToI32x4, b.ExtAddPairwiseSVecI16x8ToI32x4].includes(wordSum.op)) return expr;
  const halfSum = b.getExpressionInfo(wordSum.value) as b.UnaryInfo;
  if (halfSum.id !== b.UnaryId || ![b.ExtAddPairwiseUVecI8x16ToI16x8, b.ExtAddPairwiseSVecI8x16ToI16x8].includes(halfSum.op)) return expr;
  const bits = b.getExpressionInfo(halfSum.value) as b.UnaryInfo;
  if (bits.id !== b.UnaryId || bits.op !== b.PopcntVecI8x16) return expr;

  if (horizontal) {
    // Every word counts four bytes, so all but its low byte are zero.
    // Pair adjacent words as halfwords and fill the intervening lanes
    // from those known zeros. The tee still publishes the original sum.
    const layout = [0, 1, 4, 5, 2, 3, 2, 3, 8, 9, 12, 13, 10, 11, 10, 11];
    const reordered = horizontal === "shuffle"
      ? m.i8x16.shuffle(sum.left, m.local.get(words.index, b.v128), layout)
      : m.i8x16.swizzle(sum.left, m.v128.const(layout));
    return m.i32x4.extadd_pairwise_i16x8_u(reordered);
  }

  const saved = raw._BinaryenFunctionAddVar(func, b.v128);
  raw._BinaryenUnarySetValue(halfSum.value, m.local.tee(saved, bits.value, b.v128));
  const count = (index: number) => m.i64.popcnt(m.i64x2.extract_lane(m.local.get(saved, b.v128), index));
  const result = m.block(null, [
    m.drop(sum.left),
    m.i64x2.replace_lane(m.i64x2.splat(count(0)), 1, count(1)),
  ], b.v128);
  inputs.set(result, { saved, source: bits.value, wordLocal: words.index });
  return result;
}

class LocalRead extends ExpressionRewriter {
  private found = false;
  constructor(module: b.Module, private readonly indices: readonly number[]) { super(module); }
  exists(body: number): boolean {
    this.visit(body);
    return this.found;
  }
  protected visit(expr: number): number {
    if (!expr || this.found) return expr;
    const id = b.getExpressionId(expr);
    if (id === b.NopId || id === b.UnreachableId) return expr;
    let info: b.ExpressionInfo;
    try {
      info = b.getExpressionInfo(expr);
    } catch {
      this.found = true;
      return expr;
    }
    if (!vectorLoopExpressions.has(info.id) ||
        (info.id === b.LocalGetId && this.indices.includes((info as b.LocalGetInfo).index))) {
      this.found = true;
      return expr;
    }
    return super.visit(expr);
  }
  protected rewrite(expr: number): number { return expr; }
}

type WordInput = b.LoadInfo | { op: number; left: b.LoadInfo; right: b.LoadInfo };
function wordInput(expr: number): WordInput | undefined {
  const load = (value: number) => {
    const n = b.getExpressionInfo(value) as b.LoadInfo;
    return n.id === b.LoadId && n.type === b.v128 && n.bytes === 16 && !n.isAtomic &&
      n.offset >= 0 && n.offset <= 0xfffffff7 ? n : undefined;
  };
  const direct = load(expr);
  if (direct) return direct;
  const binary = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (binary.id !== b.BinaryId ||
      ![b.AndVec128, b.OrVec128, b.XorVec128, b.AndNotVec128].includes(binary.op)) return;
  const left = load(binary.left), right = load(binary.right);
  if (left && right) return { op: binary.op, left, right };
  return undefined;
}

function wordPopcounts(m: b.Module, func: number, store: b.StoreInfo, input: WordInput): number {
  const dst = raw._BinaryenFunctionAddVar(func, b.i32);
  const statements = [m.local.set(dst, store.ptr)];
  const read = (load: b.LoadInfo) => {
    const ptr = raw._BinaryenFunctionAddVar(func, b.i32);
    statements.push(m.local.set(ptr, load.ptr));
    return [0, 8].map(offset => {
      const slot = raw._BinaryenFunctionAddVar(func, b.i64);
      const value = m.i64.load(load.offset + offset, Math.min(load.align, 8), m.local.get(ptr, b.i32));
      statements.push(m.local.set(slot, value));
      return m.local.get(slot, b.i64);
    });
  };
  let words: number[];
  if ("op" in input) {
    const left = read(input.left), right = read(input.right);
    words = left.map((word, lane) => {
      if (input.op === b.XorVec128) return m.i64.xor(word, right[lane]);
      if (input.op === b.OrVec128) return m.i64.or(word, right[lane]);
      const other = input.op === b.AndNotVec128 ? m.i64.xor(right[lane], m.i64.const(-1, -1)) : right[lane];
      return m.i64.and(word, other);
    });
  } else words = read(input);
  // Both input words have been read. Store the high result first so that
  // an out-of-bounds destination preserves the vector store's trap behavior.
  for (const lane of [1, 0]) {
    statements.push(m.i64.store(store.offset + 8 * lane, Math.min(store.align, 8),
      m.local.get(dst, b.i32), m.i64.popcnt(words[lane])));
  }
  return m.block(null, statements);
}

// Snapshot the destination before evaluating the source. A high-word store
// checks the full address range before the first word is changed.
export function storeLanePopcounts(m: b.Module, func: number, expr: number, inputs: Map<number, PopcountInput>,
  scalarLoads?: "all" | "single" | "expose"): number {
  const store = b.getExpressionInfo(expr) as b.StoreInfo;
  const input = inputs.get(store.value);
  if (!input || store.bytes !== 16 || store.isAtomic || store.offset < 0 ||
      store.offset > 0xfffffff7 || (m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory)) ||
      m.getMemoryInfo().shared) return expr;
  if ((scalarLoads === "all" || scalarLoads === "single") && !(m.getFeatures() & b.Features.SharedEverything)) {
    const original = b.getExpressionInfo(input.source) as b.LocalSetInfo;
    const tee = original.id === b.LocalSetId && original.isTee;
    const direct = wordInput(tee ? original.value : input.source);
    const removed = tee ? [input.wordLocal, original.index] : [input.wordLocal];
    if (direct && (scalarLoads === "all" || !("op" in direct)) &&
        !new LocalRead(m, removed).exists(b.getFunctionInfo(func).body))
      return wordPopcounts(m, func, store, direct);
  }
  const block = b.getExpressionInfo(store.value) as b.BlockInfo;
  const dst = raw._BinaryenFunctionAddVar(func, b.i32);
  const write = (lane: number) => m.i64.store(store.offset + 8 * lane, Math.min(8, store.align),
    m.local.get(dst, b.i32), m.i64.popcnt(m.i64x2.extract_lane(m.local.get(input.saved, b.v128), lane)));
  return m.block(null, [m.local.set(dst, store.ptr), block.children[0], write(1), write(0)]);
}
