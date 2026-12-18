import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";

export function commonBytePredicates(): boolean {
  return (
    process.env["AS_SIMD_PORTABLE_PREDICATES"] === "1" ||
    (process.env["AS_SIMD_PORTABLE_PREDICATES"] !== "0" &&
      process.env["AS_SIMD_LOOP_CONSTANTS"] !== "0")
  );
}

// Limit the entry cost to leaf functions with straight-line operations and loops.
export const vectorLoopExpressions = new Set([
  b.BlockId,
  b.IfId,
  b.LoopId,
  b.BreakId,
  b.SwitchId,
  b.ReturnId,
  b.NopId,
  b.DropId,
  b.UnreachableId,
  b.LocalGetId,
  b.LocalSetId,
  b.GlobalGetId,
  b.GlobalSetId,
  b.ConstId,
  b.LoadId,
  b.StoreId,
  b.UnaryId,
  b.BinaryId,
  b.SelectId,
  b.SIMDExtractId,
  b.SIMDReplaceId,
  b.SIMDShiftId,
  b.SIMDTernaryId,
  b.SIMDShuffleId,
  b.SIMDLoadId,
  b.SIMDLoadStoreLaneId,
  b.MemorySizeId,
]);
const raw = b as unknown as {
  _BinaryenFunctionAddVar(f: number, type: number): number;
  _BinaryenFunctionSetBody(f: number, expr: number): void;
};
class Constants extends ExpressionRewriter {
  counts = new Map<string, number>();
  inLoop = new Set<string>();
  private depth = 0;
  eligible = true;
  inspect(expr: number) {
    this.visit(expr);
  }
  protected visit(expr: number): number {
    if (!expr || !this.eligible) return expr;
    if (!vectorLoopExpressions.has(b.getExpressionId(expr))) {
      this.eligible = false;
      return expr;
    }
    const loop = b.getExpressionId(expr) === b.LoopId;
    if (loop) this.depth++;
    const result = super.visit(expr);
    if (loop) this.depth--;
    return result;
  }
  protected rewrite(expr: number): number {
    const id = b.getExpressionId(expr);

    if (id === b.ConstId && b.getExpressionType(expr) === b.v128) {
      const key = (
        (b.getExpressionInfo(expr) as b.ConstInfo).value as number[]
      ).join(",");
      if (this.depth) this.inLoop.add(key);
      this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    }
    return expr;
  }
}
class Invariants extends ExpressionRewriter {
  constructor(
    m: b.Module,
    private slots: Map<string, number>,
  ) {
    super(m);
  }
  replace(body: number) {
    return this.visit(body);
  }
  protected rewrite(expr: number): number {
    if (
      b.getExpressionId(expr) !== b.ConstId ||
      b.getExpressionType(expr) !== b.v128
    )
      return expr;
    const key = (
      (b.getExpressionInfo(expr) as b.ConstInfo).value as number[]
    ).join(",");
    const local = this.slots.get(key);
    return local === undefined ? expr : this.module.local.get(local, b.v128);
  }
}

/** Keep repeated vector literals live across iterations. For a standard
 * memory32 the page count is at most 65536. Masking off its low 17 bits
 * gives an exact runtime zero even at the 4 GiB limit. This lets the JIT
 * choose a local register for each constant instead of rebuilding its bits
 * at every use. No memory contents or function signatures change. */
export function hoistLoopConstants(m: b.Module, existingVectorLimit?: number): number {
  if (
    !m.hasMemory() ||
    m.getFeatures() &
      (b.Features.Memory64 |
        b.Features.MultiMemory |
        b.Features.CustomPageSizes)
  )
    return 0;
  let changed = 0;
  for (let i = 0; i < m.getNumFunctions(); i++) {
    const f = m.getFunctionByIndex(i);
    const { body, params, vars } = b.getFunctionInfo(f);
    if (!body) continue;
    if (existingVectorLimit !== undefined) {
      const existing = [...b.expandType(params), ...vars].filter(type => type === b.v128).length;
      if (existing >= existingVectorLimit) continue;
    }
    const read = new Constants(m);
    read.inspect(body);
    if (!read.eligible || !read.inLoop.size) continue;
    const keys = [...read.counts]
      .filter(([key, count]) => count >= 3 && read.inLoop.has(key))
      .sort((a, c) => c[1] - a[1])
      .slice(0, 6)
      .map(([key]) => key);
    if (!keys.length) continue;
    const zero = raw._BinaryenFunctionAddVar(f, b.v128);
    const init = [
      m.local.set(
        zero,
        m.i32x4.splat(m.i32.and(m.memory.size(), m.i32.const(0xfffe0000))),
      ),
    ];
    const slots = new Map<string, number>();
    for (const key of keys) {
      const slot = raw._BinaryenFunctionAddVar(f, b.v128);
      slots.set(key, slot);
      const literal = m.v128.const(key.split(",").map(Number));
      init.push(
        m.local.set(slot, m.v128.or(m.local.get(zero, b.v128), literal)),
      );
    }
    const rewritten = new Invariants(m, slots).replace(body);
    raw._BinaryenFunctionSetBody(
      f,
      m.block(null, [...init, rewritten], b.getExpressionType(body)),
    );
    changed++;
  }
  return changed;
}
