import b from "assemblyscript/binaryen";
import { immutableConstantInput } from "./integer-splat.js";
import { vectorLoopExpressions } from "./loop-constants.js";
import { ExpressionRewriter } from "./visitor.js";

type Mode = "1" | "2" | "3";
type Width = 32 | 64;
const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
  _BinaryenBinarySetLeft(expr: number, value: number): void;
  _BinaryenBinarySetRight(expr: number, value: number): void;
  _BinaryenExpressionGetSideEffects(expr: number, module: number): number;
  SideEffects: { ReadsLocal: number; WritesLocal: number };
};

const predicates = new Map<number, { width: Width; reverse: boolean; ordered: boolean; unsigned?: true }>([
  [b.GtUVecI32x4, { width: 32, reverse: false, ordered: false, unsigned: true }],
  [b.LtUVecI32x4, { width: 32, reverse: true, ordered: false, unsigned: true }],
  [b.LeUVecI32x4, { width: 32, reverse: false, ordered: true, unsigned: true }],
  [b.GeUVecI32x4, { width: 32, reverse: true, ordered: true, unsigned: true }],
  [b.GtSVecI32x4, { width: 32, reverse: false, ordered: false }],
  [b.LtSVecI32x4, { width: 32, reverse: true, ordered: false }],
  [b.LeSVecI32x4, { width: 32, reverse: false, ordered: true }],
  [b.GeSVecI32x4, { width: 32, reverse: true, ordered: true }],
  [b.GtSVecI64x2, { width: 64, reverse: false, ordered: false }],
  [b.LtSVecI64x2, { width: 64, reverse: true, ordered: false }],
  [b.LeSVecI64x2, { width: 64, reverse: false, ordered: true }],
  [b.GeSVecI64x2, { width: 64, reverse: true, ordered: true }],
]);

const isGet = (expr: number) => b.getExpressionId(expr) === b.LocalGetId;
const localIndex = (expr: number) => (b.getExpressionInfo(expr) as b.LocalGetInfo).index;

class LocalFacts extends ExpressionRewriter {
  private readonly prologue = new Set<number>();
  private readonly initializers = new Map<number, number>();
  private readonly earlyReads = new Set<number>();
  private readonly writes = new Map<number, number[]>();
  private readonly signless: Record<Width, Map<number, boolean>> = { 32: new Map(), 64: new Map() };
  private readonly firstLocal: number;
  private readonly snapshots: Record<Width, Map<number, number>> = { 32: new Map(), 64: new Map() };
  private readonly snapshotWrites: { value: number; left: boolean; slot: number }[] = [];
  private complete = true;

  constructor(m: b.Module, private readonly func: number) {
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
    if (!this.complete || !isGet(expr)) return expr;
    const index = localIndex(expr);
    if (this.writes.get(index)?.length !== 1 || this.earlyReads.has(index)) return expr;
    return this.initializers.get(index) ?? expr;
  }

  magnitude(expr: number, width: Width): boolean {
    if (!this.complete || !isGet(expr)) return false;
    const index = localIndex(expr);
    if (index < this.firstLocal) return false;
    const cache = this.signless[width];
    const prior = cache.get(index);
    if (prior !== undefined) return prior;
    // Non-parameter locals start at zero. Require every assignment, including
    // assignments on loop backedges, to preserve the whole sign-cleared value.
    cache.set(index, false);
    const values = this.writes.get(index);
    const ok = values?.every(value => !!maskedInput(this.module, value, width, this) || this.magnitude(value, width)) === true;
    cache.set(index, ok);
    return ok;
  }
  unmasked(expr: number, width: Width): number {
    const index = localIndex(expr);
    const saved = this.snapshots[width].get(index);
    if (saved !== undefined) return this.module.local.get(saved, b.v128);
    const writes = this.writes.get(index);
    if (!writes?.length) return expr;
    const inputs = writes.map(value => maskedInput(this.module, value, width, this));
    if (inputs.some(input => !input)) return expr;

    // Mirror the unmasked producer wherever the magnitude is assigned. Both
    // locals start at zero, so the correspondence also holds at control-flow
    // joins and reads before the first assignment. The other AND operand is
    // an immutable broadcast and cannot observe the snapshot write.
    const slot = raw._BinaryenFunctionAddVar(this.func, b.v128);
    for (const [i, value] of writes.entries()) {
      const input = inputs[i];
      const { left } = b.getExpressionInfo(value) as b.BinaryInfo;
      this.snapshotWrites.push({ value, left: input === left, slot });
    }
    this.snapshots[width].set(index, slot);
    return this.module.local.get(slot, b.v128);
  }

  installSnapshots(): void {
    // A comparison can be nested in the producer of an assignment. Install
    // after the walk so that revisiting that producer cannot erase its tee.
    for (const { value, left, slot } of this.snapshotWrites) {
      const node = b.getExpressionInfo(value) as b.BinaryInfo;
      const tee = this.module.local.tee(slot, left ? node.left : node.right, b.v128);
      if (left) raw._BinaryenBinarySetLeft(value, tee);
      else raw._BinaryenBinarySetRight(value, tee);
    }
  }

}

function broadcast(m: b.Module, at: number, width: Width, expected: bigint, locals?: LocalFacts): boolean {
  const ref = immutableConstantInput(m, locals?.constant(at) ?? at);
  const id = b.getExpressionId(ref);
  if (id === b.ConstId) {
    const bytes = (b.getExpressionInfo(ref) as b.ConstInfo).value;
    if (!Array.isArray(bytes)) return false;
    const view = new DataView(Uint8Array.from(bytes).buffer);
    for (let offset = 0; offset < 16; offset += width / 8) {
      const bits = width === 32 ? BigInt(view.getUint32(offset, true)) : view.getBigUint64(offset, true);
      if (bits !== expected) return false;
    }
    return true;
  }
  if (id !== b.UnaryId) return false;
  const { op, value } = b.getExpressionInfo(ref) as b.UnaryInfo;
  if (op !== (width === 32 ? b.SplatVecI32x4 : b.SplatVecI64x2)) return false;
  const scalar = immutableConstantInput(m, locals?.constant(value) ?? value);
  if (b.getExpressionId(scalar) !== b.ConstId) return false;
  const bits = (b.getExpressionInfo(scalar) as b.ConstInfo).value;
  return (typeof bits === "number" || typeof bits === "bigint") && BigInt.asUintN(width, BigInt(bits)) === expected;
}

function maskedInput(m: b.Module, expr: number, width: Width, locals?: LocalFacts): number {
  if (b.getExpressionId(expr) !== b.BinaryId) return 0;
  const { op, left, right } = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (op !== b.AndVec128) return 0;
  const mask = (1n << BigInt(width - 1)) - 1n;
  if (broadcast(m, right, width, mask, locals)) return left;
  return broadcast(m, left, width, mask, locals) ? right : 0;
}

/** Classify IEEE NaN bits while evaluating the vector producer once. */
export function lowerNaNMask(m: b.Module, expr: number, func: number, mode: Mode, facts?: () => LocalFacts): number {
  const { op, left, right } = b.getExpressionInfo(expr) as b.BinaryInfo;
  const predicate = predicates.get(op);
  if (!predicate || (mode === "1" && !predicate.unsigned)) return expr;
  const { width, reverse, ordered } = predicate;
  const bound = reverse ? left : right;
  const magnitude = reverse ? right : left;
  const infinity = width === 32 ? 0x7f800000n : 0x7ff0000000000000n;
  const id = b.getExpressionId(magnitude);
  if (id !== b.BinaryId && id !== b.LocalGetId && id !== b.LocalSetId) return expr;
  const boundId = b.getExpressionId(bound);
  if (boundId !== b.ConstId && boundId !== b.UnaryId && boundId !== b.LocalGetId && boundId !== b.GlobalGetId)
    return expr;
  const value = id === b.LocalSetId ? (b.getExpressionInfo(magnitude) as b.LocalSetInfo).value : magnitude;
  const valueId = b.getExpressionId(value);
  if (valueId !== b.LocalGetId && (valueId !== b.BinaryId ||
      (b.getExpressionInfo(value) as b.BinaryInfo).op !== b.AndVec128)) return expr;
  const boundMatches = broadcast(m, bound, width, infinity);
  if (!boundMatches && b.getExpressionId(immutableConstantInput(m, bound)) === b.ConstId) return expr;
  let input = maskedInput(m, value, width);
  if (input && boundMatches) {
    if (id === b.LocalSetId) input = magnitude;
  } else {
    const locals = facts?.();
    if (!locals || !broadcast(m, bound, width, infinity, locals)) return expr;
    input = maskedInput(m, value, width, locals);
    if (input && id === b.LocalSetId) input = magnitude;
    if (!input && locals.magnitude(magnitude, width))
      input = mode === "3" ? locals.unmasked(magnitude, width) : magnitude;
    if (!input) return expr;
  }
  if (mode === "1") {
    if (reverse) return ordered ? m.i32x4.ge_s(left, right) : m.i32x4.lt_s(left, right);
    return ordered ? m.i32x4.le_s(left, right) : m.i32x4.gt_s(left, right);
  }
  const lanes = width === 64 ? m.f64x2 : m.f32x4;
  const compare = ordered ? lanes.eq : lanes.ne;
  if (isGet(input)) return compare(input, m.copyExpression(input));
  if (b.getExpressionId(input) === b.LocalSetId && b.getExpressionType(input) === b.v128) {
    const { index } = b.getExpressionInfo(input) as b.LocalSetInfo;
    return compare(input, m.local.get(index, b.v128));
  }
  if (!func) return expr;
  const slot = raw._BinaryenFunctionAddVar(func, b.v128);
  return compare(m.local.tee(slot, input, b.v128), m.local.get(slot, b.v128));
}

export class NaNMasks extends ExpressionRewriter {
  rewrites = 0;
  private facts?: LocalFacts;

  constructor(module: b.Module, private readonly mode: Mode) { super(module); }

  runFunction(func: number): void {
    this.facts = undefined;
    super.runFunction(func);
    this.finishFunction();
  }

  private finishFunction(): void {
    this.facts?.installSnapshots();
    this.facts = undefined;
  }

  protected rewrite(expr: number): number {
    if (b.getExpressionId(expr) !== b.BinaryId) return expr;
    const func = this.currentFunction;
    const result = lowerNaNMask(this.module, expr, func, this.mode, () => this.facts ??= new LocalFacts(this.module, func));
    if (result !== expr) this.rewrites++;
    return result;
  }
}
