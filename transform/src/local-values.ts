import b from "assemblyscript/binaryen";
import { vectorLoopExpressions } from "./loop-constants.js";
import { ExpressionRewriter } from "./visitor.js";

const raw = b as unknown as {
  _BinaryenExpressionGetSideEffects(expr: number, module: number): number;
  SideEffects: { ReadsLocal: number; WritesLocal: number };
};

export const isLocalGet = (expr: number) => b.getExpressionId(expr) === b.LocalGetId;
export const localIndex = (expr: number) => (b.getExpressionInfo(expr) as b.LocalGetInfo).index;

/** Whole-function local writes and single, straight-line entry initializers. */
export class LocalValues extends ExpressionRewriter {
  private readonly prologue = new Set<number>();
  private readonly initializers = new Map<number, number>();
  private readonly earlyReads = new Set<number>();
  protected readonly writes = new Map<number, number[]>();
  protected readonly firstLocal: number;
  protected complete = true;

  constructor(m: b.Module, protected readonly func: number) {
    super(m);
    const { body, params } = b.getFunctionInfo(func);
    this.firstLocal = b.expandType(params).length;
    if (b.getExpressionId(body) === b.BlockId) {
      for (const child of (b.getExpressionInfo(body) as b.BlockInfo).children) {
        const id = b.getExpressionId(child);
        if (id === b.NopId) continue;
        if (id !== b.LocalSetId) break;
        this.prologue.add(child);
      }
    }
    this.visit(body);
  }

  protected visit(expr: number): number {
    if (!expr || !this.complete) return expr;
    const id = b.getExpressionId(expr);
    if (id === b.NopId || id === b.UnreachableId) return expr;
    if (vectorLoopExpressions.has(id) || id === b.CallId || id === b.CallIndirectId) return super.visit(expr);
    // Opaque proposals are fine when they cannot hide a write or an early read.
    const { ReadsLocal, WritesLocal } = raw.SideEffects;
    const effects = raw._BinaryenExpressionGetSideEffects(expr, this.module.ptr);
    if (effects & (ReadsLocal | WritesLocal)) this.complete = false;
    return expr;
  }

  protected rewrite(expr: number): number {
    const id = b.getExpressionId(expr);
    if (id === b.LocalSetId) {
      const { index, value } = b.getExpressionInfo(expr) as b.LocalSetInfo;
      const list = this.writes.get(index);
      if (list) list.push(value);
      else this.writes.set(index, [value]);
      if (this.prologue.has(expr)) this.initializers.set(index, value);
    } else if (id === b.LocalGetId) {
      const index = localIndex(expr);
      if (!this.initializers.has(index)) this.earlyReads.add(index);
    }
    return expr;
  }

  constant(expr: number): number {
    if (!this.complete || !isLocalGet(expr)) return expr;
    const index = localIndex(expr);
    if (this.writes.get(index)?.length !== 1 || this.earlyReads.has(index)) return expr;
    return this.initializers.get(index) ?? expr;
  }

}
