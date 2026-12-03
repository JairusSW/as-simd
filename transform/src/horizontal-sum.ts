import b from "assemblyscript/binaryen";

// The scalar sum is committed on loop exit. Reject inputs or other statements
// that can read its intermediate value, branch, throw, or overwrite it.
function independent(expr: number, sum: number): boolean {
  const info = () => b.getExpressionInfo(expr);
  switch (b.getExpressionId(expr)) {
    case b.ConstId:
    case b.GlobalGetId:
      return true;
    case b.LocalGetId:
      return (info() as b.LocalGetInfo).index !== sum;
    case b.LocalSetId: {
      const s = info() as b.LocalSetInfo;
      return s.index !== sum && independent(s.value, sum);
    }
    case b.UnaryId:
      return independent((info() as b.UnaryInfo).value, sum);
    case b.BinaryId: {
      const pair = info() as b.BinaryInfo;
      return independent(pair.left, sum) && independent(pair.right, sum);
    }
    case b.LoadId:
      return independent((info() as b.LoadInfo).ptr, sum);
    case b.SIMDLoadId:
      return independent((info() as b.SIMDLoadInfo).ptr, sum);
    case b.SIMDShiftId: {
      const op = info() as b.SIMDShiftInfo;
      return independent(op.vec, sum) && independent(op.shift, sum);
    }
    default:
      return false;
  }
}

function fourLanes(expr: number, sum: number): number {
  const terms: number[] = [];
  const collect = (x: number): boolean => {
    if (b.getExpressionId(x) === b.BinaryId) {
      const n = b.getExpressionInfo(x) as b.BinaryInfo;
      if (n.op === b.AddInt32) return collect(n.left) && collect(n.right);
    }
    terms.push(x);
    return terms.length <= 4;
  };
  if (!collect(expr) || terms.length !== 4) return 0;
  let lanes = 0,
    input = 0,
    saved = -1;
  for (const x of terms) {
    if (b.getExpressionId(x) !== b.SIMDExtractId) return 0;
    const lane = b.getExpressionInfo(x) as b.SIMDExtractInfo;
    if (lane.op !== b.ExtractLaneVecI32x4) return 0;
    lanes |= 1 << lane.index;
    if (![b.LocalGetId, b.LocalSetId].includes(b.getExpressionId(lane.vec)))
      return 0;
    const v = b.getExpressionInfo(lane.vec) as b.LocalSetInfo;
    if (!input) {
      if (v.id !== b.LocalGetId && !(v.id === b.LocalSetId && v.isTee))
        return 0;
      input = lane.vec;
      saved = v.index;
    } else if (v.id !== b.LocalGetId || v.index !== saved) return 0;
  }
  return lanes === 15 && independent(input, sum) ? input : 0;
}

// Addition modulo 2^32 commutes with horizontal reduction, including for
// signed products and overflow. Keep the original loop and all vector writes.
export function deferHorizontalSum(
  m: b.Module,
  func: number,
  schedule: () => number,
  work: number,
  body: number[],
  counter: number,
  saved: number,
): number {
  if (!body.length || b.getExpressionId(body[0]) !== b.LocalSetId) return 0;
  const set = b.getExpressionInfo(body[0]) as b.LocalSetInfo;
  if (
    set.id !== b.LocalSetId ||
    set.isTee ||
    set.index === counter ||
    set.index === saved
  )
    return 0;
  if (b.getExpressionId(set.value) !== b.BinaryId) return 0;
  const add = b.getExpressionInfo(set.value) as b.BinaryInfo;
  if (add.id !== b.BinaryId || add.op !== b.AddInt32) return 0;
  const sum = set.index;
  const readsSum = (x: number) => {
    if (b.getExpressionId(x) !== b.LocalGetId) return false;
    const n = b.getExpressionInfo(x) as b.LocalGetInfo;
    return n.id === b.LocalGetId && n.index === sum;
  };
  const terms = readsSum(add.left)
    ? add.right
    : readsSum(add.right)
      ? add.left
      : 0;
  if (!terms) return 0;
  const input = fourLanes(terms, sum);
  if (!input || !body.slice(1).every((x) => independent(x, sum))) return 0;
  const raw = b as unknown as {
    _BinaryenFunctionAddVar(f: number, t: number): number;
    _BinaryenBlockSetChildAt(block: number, index: number, value: number): void;
  };
  const acc = raw._BinaryenFunctionAddVar(func, b.v128);
  const read = () => m.local.get(acc, b.v128);
  raw._BinaryenBlockSetChildAt(
    work,
    0,
    m.local.set(acc, m.i32x4.add(read(), input)),
  );
  const lane = (i: number) => m.i32x4.extract_lane(read(), i);
  const total = m.i32.add(
    m.i32.add(lane(0), lane(1)),
    m.i32.add(lane(2), lane(3)),
  );
  return m.block(null, [
    m.local.set(acc, m.i32x4.splat(m.i32.const(0))),
    schedule(),
    m.local.set(sum, m.i32.add(m.local.get(sum, b.i32), total)),
  ]);
}
