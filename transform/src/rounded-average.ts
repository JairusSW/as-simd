import b from "assemblyscript/binaryen";

function local(expr: number): number {
  const info = b.getExpressionInfo(expr) as b.LocalSetInfo;
  if (info.id === b.LocalGetId || (info.id === b.LocalSetId && info.isTee))
    return info.index;
  return -1;
}

function readsOnly(expr: number): boolean {
  const n = b.getExpressionInfo(expr);
  switch (n.id) {
    case b.LocalGetId:
    case b.ConstId:
      return true;
    case b.LoadId:
    case b.SIMDLoadId:
      return readsOnly((n as b.LoadInfo).ptr);
    case b.UnaryId:
      return readsOnly((n as b.UnaryInfo).value);
    case b.BinaryId: {
      const { left, right } = n as b.BinaryInfo;
      return readsOnly(left) && readsOnly(right);
    }
    default:
      return false;
  }
}

// ceil((a+b)/2) = (a|b) - ((a^b) >> 1), without widening either lane.
export function fuseRoundedAverage(m: b.Module, expr: number): number {
  const sub = b.getExpressionInfo(expr) as b.BinaryInfo;
  const bytes = sub.op === b.SubVecI8x16;
  if (!bytes && sub.op !== b.SubVecI16x8) return expr;
  const union = b.getExpressionInfo(sub.left) as b.BinaryInfo;
  const shift = b.getExpressionInfo(sub.right) as b.SIMDShiftInfo;
  if (
    union.id !== b.BinaryId ||
    union.op !== b.OrVec128 ||
    shift.id !== b.SIMDShiftId ||
    shift.op !== (bytes ? b.ShrUVecI8x16 : b.ShrUVecI16x8)
  )
    return expr;
  const count = b.getExpressionInfo(shift.shift) as b.ConstInfo;
  const diff = b.getExpressionInfo(shift.vec) as b.BinaryInfo;
  if (
    count.id !== b.ConstId ||
    count.value !== 1 ||
    diff.id !== b.BinaryId ||
    diff.op !== b.XorVec128 ||
    b.getExpressionId(diff.left) !== b.LocalGetId ||
    b.getExpressionId(diff.right) !== b.LocalGetId
  )
    return expr;
  const a = local(union.left),
    c = local(union.right);
  const x = local(diff.left),
    y = local(diff.right);
  if (
    a < 0 ||
    c < 0 ||
    a === c ||
    !((a === x && c === y) || (a === y && c === x))
  )
    return expr;
  // A nested assignment in the second operand could change the first local
  // before XOR reads it again. Keep both original tees and their load order.
  const second = b.getExpressionInfo(union.right) as b.LocalSetInfo;
  if (second.id === b.LocalSetId && !readsOnly(second.value)) return expr;
  return (bytes ? m.i8x16 : m.i16x8).avgr_u(union.left, union.right);
}
