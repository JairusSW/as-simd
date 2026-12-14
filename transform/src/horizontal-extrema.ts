import b from "assemblyscript/binaryen";
import { extractedTerm } from "./horizontal-sum.js";

function node<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}
const local = (expr: number) => node<b.LocalGetInfo>(expr, b.LocalGetId)?.index;

type Ordering = { signed: boolean; maximum: boolean };
const comparisons = new Map([
  [b.LtSInt32, { signed: true, maximum: false }],
  [b.GtSInt32, { signed: true, maximum: true }],
  [b.LtUInt32, { signed: false, maximum: false }],
  [b.GtUInt32, { signed: false, maximum: true }],
]);
const laneTypes = new Map<number, { bytes: number; signed?: boolean }>([
  [b.ExtractLaneSVecI8x16, { bytes: 1, signed: true }],
  [b.ExtractLaneUVecI8x16, { bytes: 1, signed: false }],
  [b.ExtractLaneSVecI16x8, { bytes: 2, signed: true }],
  [b.ExtractLaneUVecI16x8, { bytes: 2, signed: false }],
  [b.ExtractLaneVecI32x4, { bytes: 4 }],
]);

/** Unknown nodes are barriers. A skipped update owns its scratch writes. */
function independent(expr: number, forbidden: ReadonlySet<number>, skip: number, wholeFunction = false): boolean {
  if (!expr || expr === skip) return true;
  let value: b.ExpressionInfo;
  try {
    value = b.getExpressionInfo(expr);
  } catch {
    return false;
  }
  const check = (child: number) => independent(child, forbidden, skip, wholeFunction);
  switch (value.id) {
    case b.ConstId:
    case b.GlobalGetId:
    case b.NopId:
      return true;
    case b.LocalGetId:
      return !forbidden.has((value as b.LocalGetInfo).index);
    case b.LocalSetId: {
      const { index, value: child } = value as b.LocalSetInfo;
      return !forbidden.has(index) && check(child);
    }
    case b.BlockId: return (value as b.BlockInfo).children.every(check);
    case b.IfId: {
      const { condition, ifTrue, ifFalse } = value as b.IfInfo;
      return check(condition) && check(ifTrue) && check(ifFalse);
    }
    case b.LoopId: return check((value as b.LoopInfo).body);
    case b.ReturnId: return wholeFunction && check((value as b.ReturnInfo).value);
    case b.BreakId: {
      const { condition, value: child } = value as b.BreakInfo;
      return wholeFunction && check(condition) && check(child);
    }
    case b.SelectId: {
      const { condition, ifTrue, ifFalse } = value as b.SelectInfo;
      return check(condition) && check(ifTrue) && check(ifFalse);
    }
    case b.BinaryId: {
      const { left, right } = value as b.BinaryInfo;
      return check(left) && check(right);
    }
    case b.UnaryId: return check((value as b.UnaryInfo).value);
    case b.LoadId: return check((value as b.LoadInfo).ptr);
    case b.StoreId: {
      const { ptr, value: child } = value as b.StoreInfo;
      return check(ptr) && check(child);
    }
    case b.SIMDExtractId: return check((value as b.SIMDExtractInfo).vec);
    default: return false;
  }
}

type Value = { local?: number; version?: number };
function matchExtremum(expr: number, counter: number, saved: number) {
  const update = node<b.LocalSetInfo>(expr, b.LocalSetId);
  if (!update || update.isTee || update.index === counter || update.index === saved ||
      b.getExpressionId(update.value) !== b.SelectId) return;
  const scalar = update.index;
  const scratch = new Map<number, number>();
  let kind: Ordering | undefined, laneType = 0, lanes = 0, input = 0, vector = -1, seeds = 0;
  function read(x: number, depth: number): Value | undefined {
    if (depth > 24) return;
    const tee = node<b.LocalSetInfo>(x, b.LocalSetId);
    if (tee?.isTee) {
      if (tee.index === scalar || tee.index === counter || tee.index === saved || !read(tee.value, depth + 1)) return;
      const version = (scratch.get(tee.index) ?? 0) + 1;
      scratch.set(tee.index, version);
      return { local: tee.index, version };
    }
    const select = node<b.SelectInfo>(x, b.SelectId);
    if (select) {
      const first = read(select.ifTrue, depth + 1);
      const next = first && read(select.ifFalse, depth + 1);
      const test = node<b.BinaryInfo>(select.condition, b.BinaryId);
      if (!test || first?.local === undefined || next?.local === undefined ||
          first.local === next.local || first.version !== scratch.get(first.local)) return;
      const order = comparisons.get(test.op);
      if (!order) return;
      const left = local(test.left), right = local(test.right);
      const reversed = left === next.local && right === first.local;
      if (!reversed && (left !== first.local || right !== next.local)) return;
      const maximum = order.maximum !== reversed;
      if (kind && (kind.signed !== order.signed || kind.maximum !== maximum)) return;
      kind = { signed: order.signed, maximum };
      return {};
    }
    if (local(x) === scalar) return ++seeds === 1 ? { local: scalar } : undefined;
    const extracted = extractedTerm(x);
    if (!extracted || !laneTypes.has(extracted.op) || laneType && extracted.op !== laneType ||
        (lanes & (1 << extracted.lane.index))) return;
    laneType = extracted.op;
    const { vec, index } = extracted.lane;
    if (!input) {
      const assignment = node<b.LocalSetInfo>(vec, b.LocalSetId);
      vector = local(vec) ?? (assignment?.isTee ? assignment.index : -1);
      if (vector < 0) return;
      input = vec;
    } else if (local(vec) !== vector) {
      return;
    }
    lanes |= 1 << index;
    return {};
  }
  if (!read(update.value, 0) || !kind || !laneType || seeds !== 1) return;
  const lane = laneTypes.get(laneType)!;
  if (lanes !== (1 << (16 / lane.bytes)) - 1 || lane.signed !== undefined && lane.signed !== kind.signed)
    return;
  const scratchNames = new Set(scratch.keys());
  // A producer cannot read a scalar scratch local that the fold removes.
  if (!independent(input, new Set([...scratchNames, scalar]), 0)) return;
  return { scalar, input, scratch: scratchNames, bytes: lane.bytes, ...kind };
}

function plainRangeGuard(expr: number): boolean {
  const range = node<b.BinaryInfo>(expr, b.BinaryId);
  return !!range && [b.LtSInt32, b.LtUInt32, b.LeSInt32, b.LeUInt32].includes(range.op) &&
    [range.left, range.right].every(operand =>
      local(operand) !== undefined || b.getExpressionId(operand) === b.ConstId);
}

export function deferHorizontalExtrema(
  m: b.Module, func: number, schedule: (banks: ReadonlyMap<number, readonly number[]>) => number,
  work: number, guard: number, body: number[], counter: number, saved: number, width: number,
): number {
  if ((counter < 0 && !plainRangeGuard(guard)) || body.length > 64 ||
      m.getFeatures() & b.Features.ExceptionHandling) return 0;
  const entry = b.getFunctionInfo(func).body;
  const updates = body.flatMap((expr, index) => {
    const update = matchExtremum(expr, counter, saved);
    if (!update || !independent(entry, update.scratch, expr, true)) return [];
    const scalar = new Set([update.scalar]);
    if (!independent(guard, scalar, 0) ||
        !body.every((item, i) => i === index || independent(item, scalar, 0))) return [];
    return [{ index, ...update }];
  });
  if (!updates.length) return 0;
  const raw = b as unknown as {
    _BinaryenFunctionAddVar(func: number, type: number): number;
    _BinaryenBlockSetChildAt(block: number, index: number, child: number): void;
  };
  const init: number[] = [], flush: number[] = [];
  const banks = new Map<number, readonly number[]>();
  // Only fold the vector identity into the scalar seed if the loop ran.
  // A narrow lane identity can change an out-of-range seed on empty input.
  const entered = raw._BinaryenFunctionAddVar(func, b.i32);
  init.push(m.local.set(entered, counter < 0 ? m.copyExpression(guard) : m.local.get(counter, b.i32)));
  for (const { index, scalar, input, bytes, signed, maximum } of updates) {
    const locals = Array.from({ length: width }, () => raw._BinaryenFunctionAddVar(func, b.v128));
    const [acc] = locals;
    if (width > 1) banks.set(acc, locals);
    const read = () => m.local.get(acc, b.v128);
    const vectors = bytes === 1 ? m.i8x16 : bytes === 2 ? m.i16x8 : m.i32x4;
    const combine = (x: number, y: number) => maximum ? signed ? vectors.max_s(x, y) : vectors.max_u(x, y) :
      signed ? vectors.min_s(x, y) : vectors.min_u(x, y);
    const bound = signed ? 2 ** (bytes * 8 - 1) : 2 ** (bytes * 8);
    const neutral = maximum ? signed ? -bound : 0 : bound - 1;
    init.push(...locals.map(index => m.local.set(index, vectors.splat(m.i32.const(neutral | 0)))));
    raw._BinaryenBlockSetChildAt(work, index, m.local.set(acc, combine(read(), input)));
    const reduce = locals.slice(1).map(index => m.local.set(acc, combine(read(), m.local.get(index, b.v128))));
    for (let shift = 8; shift >= bytes; shift /= 2) {
      const mask = Array.from({ length: 16 }, (_, i) => (i + shift) & 15);
      reduce.push(m.local.set(acc, combine(read(), m.i8x16.shuffle(read(), read(), mask))));
    }
    const extracted = bytes === 4 ? m.i32x4.extract_lane(read(), 0) :
      bytes === 2 ? signed ? m.i16x8.extract_lane_s(read(), 0) : m.i16x8.extract_lane_u(read(), 0) :
        signed ? m.i8x16.extract_lane_s(read(), 0) : m.i8x16.extract_lane_u(read(), 0);
    const extreme = raw._BinaryenFunctionAddVar(func, b.i32);
    const result = () => m.local.get(extreme, b.i32);
    const seed = () => m.local.get(scalar, b.i32);
    const compare = maximum ? signed ? m.i32.gt_s : m.i32.gt_u : signed ? m.i32.lt_s : m.i32.lt_u;
    flush.push(m.if(m.local.get(entered, b.i32), m.block(null, [
      ...reduce,
      m.local.set(extreme, extracted),
      m.local.set(scalar, m.select(compare(seed(), result()), seed(), result())),
    ])));
  }
  return m.block(null, [...init, schedule(banks), ...flush]);
}
