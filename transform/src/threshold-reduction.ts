import b from "assemblyscript/binaryen";
import { wholeVectorEquality } from "./vector-equality.js";
import { ExpressionRewriter } from "./visitor.js";

const raw = b as unknown as {
  _BinaryenFunctionAddVar(fn: number, type: number): number;
  _BinaryenUnarySetValue(expr: number, value: number): void;
  _BinaryenBinarySetLeft(expr: number, value: number): void;
};

const op = (expr: number, expected: number): b.BinaryInfo | undefined => {
  const n = b.getExpressionInfo(expr) as b.BinaryInfo;
  return n.id === b.BinaryId && n.op === expected ? n : undefined;
};

/** The sign bits of byte-wise unsigned max and OR are identical. An
 * adjacent check on the ASCII branch's fallthrough can reuse the maximum. */
export function shareByteThreshold(
  m: b.Module,
  func: number,
  first: number,
  next: number,
): boolean {
  if (b.getExpressionId(first) !== b.IfId || b.getExpressionId(next) !== b.IfId)
    return false;
  const ascii = b.getExpressionInfo(first) as b.IfInfo;
  const gate = b.getExpressionInfo(next) as b.IfInfo;
  if (
    ascii.id !== b.IfId ||
    ascii.ifFalse ||
    gate.id !== b.IfId ||
    !leavesBranch(ascii.ifTrue)
  )
    return false;
  const compare = b.getExpressionInfo(ascii.condition) as
    | b.UnaryInfo
    | b.BinaryInfo;
  let bits = 0;
  if (compare.id === b.UnaryId && compare.op === b.EqZInt32)
    bits = (compare as b.UnaryInfo).value;
  else if (compare.id === b.BinaryId && compare.op === b.EqInt32) {
    const { left, right } = compare as b.BinaryInfo;
    const isZero = (v: number) => {
      const n = b.getExpressionInfo(v) as b.ConstInfo;
      return n.id === b.ConstId && n.value === 0;
    };
    bits = isZero(right) ? left : isZero(left) ? right : 0;
  }
  if (!bits) return false;
  const bitmask = b.getExpressionInfo(bits) as b.UnaryInfo;
  const invalid = b.getExpressionInfo(gate.condition) as b.UnaryInfo;
  if (
    bitmask.id !== b.UnaryId ||
    bitmask.op !== b.BitmaskVecI8x16 ||
    invalid.id !== b.UnaryId ||
    invalid.op !== b.AnyTrueVec128
  )
    return false;
  const sub = op(invalid.value, b.SubSatUVecI8x16);
  if (!sub || !op(sub.left, b.MaxUVecI8x16)) return false;
  const used = new Set<number>();
  let budget = 15;
  function pair(or: number, max: number): number {
    if (--budget < 0) return 0;
    const union = op(or, b.OrVec128);
    const highest = op(max, b.MaxUVecI8x16);
    if (union && highest) {
      const a = pair(union.left, highest.left);
      const c = a && pair(union.right, highest.right);
      return c ? m.i8x16.max_u(a, c) : 0;
    }
    const seen = b.getExpressionInfo(or) as b.LocalSetInfo;
    const read = b.getExpressionInfo(max) as b.LocalGetInfo;
    if (
      read.id !== b.LocalGetId ||
      read.index !== seen.index ||
      used.has(read.index)
    )
      return 0;
    if (seen.id === b.LocalSetId && seen.isTee) {
      const load = b.getExpressionInfo(seen.value) as b.LoadInfo;
      if (load.id !== b.LoadId || load.type !== b.v128 || load.isAtomic)
        return 0;
      // Keep only a straight-line address. A nested vector assignment in a
      // load address could change one of the other vector inputs.
      if (!loadAddress(load.ptr)) return 0;
    } else if (seen.id !== b.LocalGetId) return 0;
    used.add(read.index);
    return or;
  }
  const maximum = pair(bitmask.value, sub.left);
  if (!maximum) return false;
  const local = raw._BinaryenFunctionAddVar(func, b.v128);
  raw._BinaryenUnarySetValue(bits, m.local.tee(local, maximum, b.v128));
  raw._BinaryenBinarySetLeft(invalid.value, m.local.get(local, b.v128));
  return true;
}

function leavesBranch(expr: number): boolean {
  const then =
    b.getExpressionId(expr) === b.BlockId
      ? (b.getExpressionInfo(expr) as b.BlockInfo)
      : undefined;
  if (then?.name) return false;
  const last = then ? then.children.at(-1) : expr;
  if (!last) return false;
  const id = b.getExpressionId(last);
  if (id === b.ReturnId) return true;
  if (id !== b.BreakId) return false;
  const exit = b.getExpressionInfo(last) as b.BreakInfo;
  return !exit.condition;
}

function loadAddress(expr: number, fuel = 8): boolean {
  if (!fuel) return false;
  const n = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (n.id === b.LocalGetId || n.id === b.ConstId) return n.type === b.i32;
  if (n.id === b.LocalSetId && n.type === b.i32)
    return loadAddress((n as unknown as b.LocalSetInfo).value, fuel - 1);
  return (
    n.id === b.BinaryId &&
    n.op === b.AddInt32 &&
    loadAddress(n.left, fuel - 1) &&
    loadAddress(n.right, fuel - 1)
  );
}

const maskWidths = new Map([
  [b.BitmaskVecI8x16, 1],
  [b.BitmaskVecI16x8, 2],
  [b.BitmaskVecI32x4, 4],
  [b.BitmaskVecI64x2, 8],
]);

const comparisonWidths = new Map<number, number>();
const opcodes = b as unknown as Record<string, number | undefined>;
for (const [width, lane] of [
  [1, "I8x16"], [2, "I16x8"], [4, "I32x4"], [8, "I64x2"],
  [4, "F32x4"], [8, "F64x2"],
] as const) {
  for (const op of ["Eq", "Ne", "Lt", "Le", "Gt", "Ge", "LtS", "LtU",
    "LeS", "LeU", "GtS", "GtU", "GeS", "GeU"]) {
    const id = opcodes[op + "Vec" + lane];
    if (id !== undefined) comparisonWidths.set(id, width);
  }
}

const predicateCombiners = new Set([b.AndVec128, b.OrVec128, b.XorVec128, b.AndNotVec128]);

// Comparison lanes contain all zeros or all ones. Boolean operations preserve
// this property at the finest width shared by their two operands.
export function predicateWidth(expr: number, depth = 6): number {
  if (!depth) return 0;
  const id = b.getExpressionId(expr);
  if (id === b.LocalSetId) {
    const tee = b.getExpressionInfo(expr) as b.LocalSetInfo;
    return tee.isTee ? predicateWidth(tee.value, depth - 1) : 0;
  }
  if (id === b.UnaryId) {
    const unary = b.getExpressionInfo(expr) as b.UnaryInfo;
    return unary.op === b.NotVec128 ? predicateWidth(unary.value, depth - 1) : 0;
  }
  if (id !== b.BinaryId) return 0;
  const binary = b.getExpressionInfo(expr) as b.BinaryInfo;
  return predicateCombiners.has(binary.op)
    ? Math.min(predicateWidth(binary.left, depth - 1), predicateWidth(binary.right, depth - 1))
    : comparisonWidths.get(binary.op) ?? 0;
}

function signMask(expr: number) {
  if (b.getExpressionId(expr) !== b.UnaryId) return;
  const node = b.getExpressionInfo(expr) as b.UnaryInfo;
  const width = maskWidths.get(node.op);
  return width ? { node, width } : undefined;
}

function i32Literal(expr: number): number | undefined {
  const value = b.getExpressionInfo(expr);
  return value.id === b.ConstId && value.type === b.i32 ? (value as b.ConstInfo).value as number : undefined;
}

/** Compare selected sign bits without constructing their packed i32 mask. */
export class SelectedMaskTests extends ExpressionRewriter {
  rewrites = 0;

  constructor(m: b.Module, private readonly laneWidths = 15, private readonly zeroOnly = false) {
    super(m);
  }

  protected rewrite(expr: number): number {
    const test = b.getExpressionInfo(expr);
    let value: number;
    let expected: number;
    let equal: boolean;
    if (test.id === b.UnaryId && (test as b.UnaryInfo).op === b.EqZInt32) {
      value = (test as b.UnaryInfo).value;
      expected = 0;
      equal = true;
    } else if (test.id === b.BinaryId) {
      const { op, left, right } = test as b.BinaryInfo;
      if (op !== b.EqInt32 && op !== b.NeInt32) return expr;
      const literal = i32Literal(right);
      const comparison = literal ?? i32Literal(left);
      if (comparison === undefined) return expr;
      expected = comparison;
      value = literal === undefined ? right : left;
      equal = op === b.EqInt32;
    } else return expr;

    const selection = b.getExpressionInfo(value) as b.BinaryInfo;
    if (selection.id !== b.BinaryId || selection.op !== b.AndInt32) return expr;
    const right = i32Literal(selection.right);
    const bits = right ?? i32Literal(selection.left);
    const mask = signMask(right === undefined ? selection.right : selection.left);
    if (bits === undefined || !mask || (mask.width & this.laneWidths) === 0 ||
        (this.zeroOnly && expected !== 0)) return expr;
    const full = (1 << (16 / mask.width)) - 1;
    const selected = bits & full;
    if (!selected || (expected & selected) !== expected) return expr;

    const v = this.module.v128;
    const signBits = (lanes: number) => v.const(Array.from({ length: 16 }, (_, i) =>
      (i + 1) % mask.width === 0 && (lanes & (1 << Math.floor(i / mask.width))) !== 0 ? 128 : 0));
    const vector = mask.node.value;
    const keep = signBits(selected);
    const difference = expected === selected ? v.andnot(keep, vector)
      : v.and(expected === 0 ? vector : v.xor(vector, signBits(expected)), keep);
    const any = v.any_true(difference);
    this.rewrites++;
    return equal ? this.module.i32.eqz(any) : any;
  }
}

/** Contract a full-lane mask comparison without gathering the sign bits. */
export class FullMaskTests extends ExpressionRewriter {
  rewrites = 0;
  private loopDepth = 0;

  constructor(m: b.Module, private readonly loopEquality = false) {
    super(m);
  }

  protected visit(expr: number): number {
    if (!this.loopEquality || !expr || b.getExpressionId(expr) !== b.LoopId)
      return super.visit(expr);
    this.loopDepth++;
    const value = super.visit(expr);
    this.loopDepth--;
    return value;
  }

  protected rewrite(expr: number): number {
    const id = b.getExpressionId(expr);
    if (id !== b.BinaryId) return expr;
    const test = b.getExpressionInfo(expr) as b.BinaryInfo;
    if (test.op !== b.EqInt32 && test.op !== b.NeInt32) return expr;
    const leftMask = signMask(test.left);
    const mask = leftMask ?? signMask(test.right);
    if (!mask) return expr;
    if (this.loopEquality && !this.loopDepth) return expr;
    const m = this.module;
    const equality = wholeVectorEquality(m, expr);
    if (equality !== expr) {
      this.rewrites++;
      return equality;
    }
    if (this.loopEquality) return expr;
    const other = b.getExpressionInfo(leftMask ? test.right : test.left);
    if (other.id !== b.ConstId || (other as b.ConstInfo).value !== (1 << (16 / mask.width)) - 1)
      return expr;
    const vector = mask.node.value;
    if (predicateWidth(vector) < mask.width) return expr;

    this.rewrites++;
    const all = mask.width === 1 ? m.i8x16.all_true(vector) :
      mask.width === 2 ? m.i16x8.all_true(vector) :
      mask.width === 4 ? m.i32x4.all_true(vector) : m.i64x2.all_true(vector);
    return test.op === b.EqInt32 ? all : m.i32.eqz(all);
  }
}

/** Keep boolean tests in SIMD and optionally gather lane bits only on a hit. */
export class SignTests extends ExpressionRewriter {
  rewrites = 0;
  private loopDepth = 0;
  private readonly blocks = new Set<string>();

  constructor(m: b.Module, private readonly mode = "1") {
    super(m);
  }

  private booleanMask(expr: number): number {
    const mask = signMask(expr);
    if (!mask) return expr;
    const m = this.module;
    let vector = mask.node.value;
    if (this.mode === "1" || predicateWidth(vector) < mask.width) {
      if (this.mode === "predicate" || this.mode === "lazy" || this.mode === "lazy-if") return expr;
      const sign = m.v128.const(
        Array.from({ length: 16 }, (_, i) => ((i + 1) % mask.width === 0 ? 128 : 0)),
      );
      vector = m.v128.and(vector, sign);
    }
    this.rewrites++;
    return m.v128.any_true(vector);
  }

  protected visitCondition(expr: number): number {
    const rewritten = super.visitCondition(expr);
    return this.mode === "1" || this.mode === "loop-exit" ? rewritten : this.booleanMask(rewritten);
  }

  protected visit(expr: number): number {
    if (this.mode !== "loop-exit" || !expr) return super.visit(expr);
    const id = b.getExpressionId(expr);
    if (id === b.LoopId) {
      this.loopDepth++;
      const value = super.visit(expr);
      this.loopDepth--;
      return value;
    }
    if (id === b.BlockId) {
      const { name } = b.getExpressionInfo(expr) as b.BlockInfo;
      if (!name) return super.visit(expr);
      const previous = this.blocks.has(name);
      this.blocks.add(name);
      const value = super.visit(expr);
      if (!previous) this.blocks.delete(name);
      return value;
    }
    return super.visit(expr);
  }

  protected rewrite(expr: number): number {
    const id = b.getExpressionId(expr);
    let mask: number;
    let equal: boolean;
    if (id === b.BreakId && (this.mode === "lazy" || this.mode === "lazy-if" || this.mode === "loop-exit"))
      return this.delayBranchMask(expr);
    if (id === b.IfId && this.mode === "lazy-if") return this.delayIfMask(expr);
    if (this.mode === "loop-exit") return expr;
    if (id === b.UnaryId) {
      const n = b.getExpressionInfo(expr) as b.UnaryInfo;
      if (n.op !== b.EqZInt32) return expr;
      mask = n.value;
      equal = true;
    } else if (id === b.BinaryId) {
      const n = b.getExpressionInfo(expr) as b.BinaryInfo;
      if (n.op !== b.EqInt32 && n.op !== b.NeInt32) return expr;
      const zero = (value: number) => {
        if (b.getExpressionId(value) !== b.ConstId) return false;
        return (b.getExpressionInfo(value) as b.ConstInfo).value === 0;
      };
      mask = zero(n.right) ? n.left : zero(n.left) ? n.right : 0;
      if (!mask) return expr;
      equal = n.op === b.EqInt32;
    } else return expr;
    const any = this.booleanMask(mask);
    return any === mask ? expr : equal ? this.module.i32.eqz(any) : any;
  }

  private delayBranchMask(expr: number): number {
    const branch = b.getExpressionInfo(expr) as b.BreakInfo;
    if (branch.value || !branch.condition) return expr;
    if (this.mode === "loop-exit" && (!this.loopDepth || !this.blocks.has(branch.name))) return expr;
    const test = this.lazyMask(branch.condition);
    if (!test) return expr;
    const m = this.module;
    return m.if(test.any, m.block(null, [test.hit, m.br(branch.name)]), test.miss);
  }

  private delayIfMask(expr: number): number {
    const branch = b.getExpressionInfo(expr) as b.IfInfo;
    const test = this.lazyMask(branch.condition);
    if (!test) return expr;
    const m = this.module;
    return m.if(test.any, m.block(null, [test.hit, branch.ifTrue]),
      branch.ifFalse ? m.block(null, [test.miss, branch.ifFalse]) : test.miss);
  }

  private lazyMask(condition: number) {
    if (b.getExpressionId(condition) !== b.LocalSetId) return;
    const tee = b.getExpressionInfo(condition) as b.LocalSetInfo;
    if (!tee.isTee) return;
    const mask = signMask(tee.value);
    if (!mask || predicateWidth(mask.node.value) < mask.width) return;

    const m = this.module;
    const vector = raw._BinaryenFunctionAddVar(this.currentFunction, b.v128);
    const saved = m.local.tee(vector, mask.node.value, b.v128);
    raw._BinaryenUnarySetValue(tee.value, m.local.get(vector, b.v128));
    this.rewrites++;
    // The original tee sets the local before either arm can read it.
    return { any: m.v128.any_true(saved), hit: m.local.set(tee.index, tee.value), miss: m.local.set(tee.index, m.i32.const(0)) };
  }
}
