import b from "assemblyscript/binaryen";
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

/** A boolean sign test needs one reduction, with no packing of lane bits. */
export class SignTests extends ExpressionRewriter {
  rewrites = 0;

  protected rewrite(expr: number): number {
    const id = b.getExpressionId(expr);
    let mask: number;
    let equal: boolean;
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
    if (b.getExpressionId(mask) !== b.UnaryId) return expr;
    const n = b.getExpressionInfo(mask) as b.UnaryInfo;
    const width = maskWidths.get(n.op);
    if (!width) return expr;
    const m = this.module;
    const sign = m.v128.const(
      Array.from({ length: 16 }, (_, i) => ((i + 1) % width === 0 ? 128 : 0)),
    );
    const any = m.v128.any_true(m.v128.and(n.value, sign));
    this.rewrites++;
    return equal ? m.i32.eqz(any) : any;
  }
}
