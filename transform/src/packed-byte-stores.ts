import b from "assemblyscript/binaryen";
import { local } from "./byte-loop.js";
import { nibbleTableExpressionPlan, packedWordExpressionPlan } from "./nibble-tables.js";
import { ExpressionRewriter } from "./visitor.js";

const raw = b as unknown as {
  _BinaryenBinary(module: number, op: number, left: number, right: number): number;
  _BinaryenSIMDShift(module: number, op: number, vector: number, shift: number): number;
  _BinaryenStoreSetValue(expr: number, value: number): void;
  _BinaryenFunctionAddVar(func: number, type: number): number;
};
const wordOps = new Set([b.AndInt64, b.OrInt64, b.XorInt64, b.ShlInt64, b.ShrUInt64]);
const vectorOps = new Set([b.AndVec128, b.OrVec128, b.XorVec128, b.AddVecI8x16]);
const vectorShifts = new Set([b.ShlVecI64x2, b.ShrUVecI64x2, b.ShlVecI8x16, b.ShrUVecI8x16, b.ShrSVecI8x16]);
type PackedValue = (load: (input: number) => number) => number;

function packedLoad(expr: number, type: number, bytes: number): number[] | undefined {
  const writes: number[] = [];
  while (b.getExpressionId(expr) === b.LocalSetId) {
    const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
    if (!set.isTee || b.getExpressionType(set.value) !== type) return;
    writes.push(set.index);
    expr = set.value;
  }
  if (b.getExpressionId(expr) !== b.LoadId) return;
  const load = b.getExpressionInfo(expr) as b.LoadInfo;
  return load.type === type && load.bytes === bytes && !load.isAtomic && local(load.ptr) !== undefined ? writes : undefined;
}

class CapturePackedValue extends ExpressionRewriter {
  constructor(m: b.Module, private readonly captures: ReadonlyMap<number, number>,
    private readonly stores: ReadonlyMap<number, number>, private readonly type: number) {
    super(m);
  }

  replace(expr: number): number {
    return this.visit(expr);
  }

  protected rewrite(expr: number): number {
    const slot = this.captures.get(expr);
    if (slot !== undefined) return this.module.local.tee(slot, expr, this.type);
    const result = this.stores.get(expr);
    if (result !== undefined) {
      const store = b.getExpressionInfo(expr) as b.StoreInfo;
      // Preserve exact load evaluation and any live local writes. Ordinary
      // dead-code elimination removes the superseded pure arithmetic.
      raw._BinaryenStoreSetValue(expr, this.module.block(null, [
        this.module.drop(store.value), result,
      ], this.type));
    }
    return expr;
  }
}

/** Reconnect packed byte maps split across local definitions. */
export class PackedByteStores extends ExpressionRewriter {
  rewrites = 0;
  readonly rewrittenFunctions = new Set<number>();

  constructor(m: b.Module, private readonly foldAccumulates = false, private readonly native = false) {
    super(m);
  }

  protected rewrite(expr: number): number {
    if (b.getExpressionId(expr) !== b.BlockId) return expr;
    const { children } = b.getExpressionInfo(expr) as b.BlockInfo;
    if (!children.some(child => b.getExpressionId(child) === b.StoreId)) return expr;

    const m = this.module;
    const type = this.native ? b.v128 : b.i64;
    const bytes = this.native ? 16 : 8;
    const xorOp = this.native ? b.XorVec128 : b.XorInt64;
    const xor = this.native ? m.v128.xor : m.i64.xor;
    const operations = this.native ? vectorOps : wordOps;
    const planMap = this.native ? nibbleTableExpressionPlan : packedWordExpressionPlan;
    const values = new Map<number, number>();
    const anchors: number[] = [];
    const candidates: { expr: number; emit: PackedValue }[] = [];
    const anchor = (expr: number): number => {
      const input = m.local.get(anchors.length, type);
      anchors.push(expr);
      return input;
    };
    const loadAnchor = (expr: number): boolean => {
      if (!expr || b.getExpressionId(expr) !== b.LocalGetId) return false;
      const { index } = b.getExpressionInfo(expr) as b.LocalGetInfo;
      return b.getExpressionId(anchors[index]) === b.LoadId;
    };
    let budget = 0;
    const value = (expr: number): number => {
      const kind = b.getExpressionId(expr);
      if (--budget < 0 || (kind !== b.LocalSetId && b.getExpressionType(expr) !== type)) return 0;
      switch (kind) {
        case b.ConstId: return m.copyExpression(expr);
        case b.LocalGetId: return values.get((b.getExpressionInfo(expr) as b.LocalGetInfo).index) ?? 0;
        case b.LoadId: return this.foldAccumulates && packedLoad(expr, type, bytes) ? anchor(expr) : 0;
        case b.LocalSetId: {
          const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
          const result = value(set.value);
          if (result) values.set(set.index, result);
          else values.delete(set.index);
          return result;
        }
        case b.BlockId: {
          if (!this.native) return 0;
          const { children } = b.getExpressionInfo(expr) as b.BlockInfo;
          // An inlined value helper can contain its own temporary
          // definitions. A branch or other statement ends this proof.
          for (const child of children.slice(0, -1)) {
            const kind = b.getExpressionId(child);
            if (kind !== b.NopId && (kind !== b.LocalSetId || !value(child))) return 0;
          }
          return children.length ? value(children.at(-1)!) : 0;
        }
        case b.BinaryId: {
          const { left, right, op } = b.getExpressionInfo(expr) as b.BinaryInfo;
          if (!operations.has(op)) return 0;
          const leftLoad = op === xorOp ? packedLoad(left, type, bytes) : undefined;
          const rightLoad = leftLoad && packedLoad(right, type, bytes);
          if (leftLoad && rightLoad) {
            // Analysis-only local identifiers name the original load pairs.
            for (const id of [...leftLoad, ...rightLoad]) values.delete(id);
            return anchor(expr);
          }
          const a = value(left);
          const d = a && value(right);
          if (this.foldAccumulates && op === xorOp && loadAnchor(a) && loadAnchor(d)) return anchor(expr);
          return d ? raw._BinaryenBinary(m.ptr, op, a, d) : 0;
        }
        case b.SIMDShiftId: {
          const { op, vec, shift } = b.getExpressionInfo(expr) as b.SIMDShiftInfo;
          if (!vectorShifts.has(op) || b.getExpressionId(shift) !== b.ConstId) return 0;
          const vector = value(vec);
          return vector ? raw._BinaryenSIMDShift(m.ptr, op, vector, m.copyExpression(shift)) : 0;
        }
        case b.UnaryId: {
          const node = b.getExpressionInfo(expr) as b.UnaryInfo;
          return node.op === b.SplatVecI8x16 && b.getExpressionId(node.value) === b.ConstId ? m.copyExpression(expr) : 0;
        }
        default: return 0;
      }
    };
    const affine = (expr: number): PackedValue | undefined => {
      const plan = planMap(expr);
      if (!plan || plan.input >= anchors.length) return;
      return load => plan.emit(m, this.currentFunction, () => load(plan.input));
    };
    const accumulate = (expr: number): PackedValue | undefined => {
      const terms: number[] = [];
      // Binaryen can reassociate the XOR with the accumulator into the
      // map's own XOR tree. Recover the map regardless of that grouping.
      const append = (term: number, depth: number): void => {
        if (depth < 3 && b.getExpressionId(term) === b.BinaryId) {
          const { op, left, right } = b.getExpressionInfo(term) as b.BinaryInfo;
          if (op === xorOp) {
            append(left, depth + 1);
            append(right, depth + 1);
            return;
          }
        }
        terms.push(term);
      };
      append(expr, 0);
      if (terms.length < 2) return;
      for (const [i, term] of terms.entries()) {
        if (b.getExpressionId(term) !== b.LocalGetId) continue;
        const { index } = b.getExpressionInfo(term) as b.LocalGetInfo;
        const map = affine(terms.filter((_, j) => i !== j)
          .reduce((a, d) => xor(a, d)));
        if (map) return load => xor(load(index), map(load));
      }
      return undefined;
    };

    for (const child of children) {
      budget = 128;
      const kind = b.getExpressionId(child);
      if (kind === b.NopId) continue;
      if (kind === b.LocalSetId) {
        const set = b.getExpressionInfo(child) as b.LocalSetInfo;
        const result = value(set.value);
        if (result) {
          values.set(set.index, result);
          continue;
        }
      } else if (kind === b.StoreId) {
        const store = b.getExpressionInfo(child) as b.StoreInfo;
        if (store.bytes === bytes && !store.isAtomic && local(store.ptr) !== undefined) {
          const mapped = value(store.value);
          if (mapped) {
            const emit = affine(mapped) ?? (this.foldAccumulates ? accumulate(mapped) : undefined);
            if (emit) candidates.push({ expr: child, emit });
            continue;
          }
        }
      }
      // No reaching definitions across control flow or unexpected effects.
      values.clear();
    }

    if (candidates.length < (this.native ? 1 : 2)) return expr;
    const captures = new Map<number, number>();
    const stores = new Map<number, number>();
    const capture = (input: number): number => {
      const expr = anchors[input];
      let slot = captures.get(expr);
      if (slot === undefined) {
        slot = raw._BinaryenFunctionAddVar(this.currentFunction, type);
        captures.set(expr, slot);
      }
      return m.local.get(slot, type);
    };
    for (const { expr: store, emit } of candidates) stores.set(store, emit(capture));
    this.rewrites += candidates.length;
    this.rewrittenFunctions.add(this.currentFunction);
    return new CapturePackedValue(m, captures, stores, type).replace(expr);
  }
}
