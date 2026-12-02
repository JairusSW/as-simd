import b from "assemblyscript/binaryen";

const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
};

function binary(expr: number, op: number): b.BinaryInfo | undefined {
  const n = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (n.id === b.BinaryId && n.op === op) return n;
  return undefined;
}

// Keep the full 128-bit constants or side-effect-free scalar broadcasts.
// The two multiplier lanes can have different values.
function multiplier(expr: number): boolean {
  const n = b.getExpressionInfo(expr) as b.UnaryInfo;
  return (
    n.type === b.v128 &&
    (n.id === b.ConstId ||
      (n.id === b.UnaryId &&
        n.op === b.SplatVecI64x2 &&
        [b.ConstId, b.LocalGetId, b.GlobalGetId].includes(
          b.getExpressionId(n.value),
        )))
  );
}

function product(expr: number) {
  const n = binary(expr, b.MulVecI64x2);
  if (!n) return;
  if (multiplier(n.right)) return { x: n.left, factor: n.right };
  if (multiplier(n.left)) return { x: n.right, factor: n.left };
  return undefined;
}

// Match state = rotl(state + word * k, distance) * scale. The shift pair
// also assigns the unrotated sum to a local that can remain live at exit.
function recurrence(expr: number) {
  const state = b.getExpressionInfo(expr) as b.LocalSetInfo;
  if (state.id !== b.LocalSetId || state.isTee) return;
  const output = product(state.value);
  if (!output) return;
  const rotate = binary(output.x, b.OrVec128);
  if (!rotate) return;
  const first = b.getExpressionInfo(rotate.left) as b.SIMDShiftInfo;
  const second = b.getExpressionInfo(rotate.right) as b.SIMDShiftInfo;
  if (
    first.id !== b.SIMDShiftId ||
    second.id !== b.SIMDShiftId ||
    !(
      (first.op === b.ShlVecI64x2 && second.op === b.ShrUVecI64x2) ||
      (first.op === b.ShrUVecI64x2 && second.op === b.ShlVecI64x2)
    )
  )
    return;
  const a = b.getExpressionInfo(first.shift) as b.ConstInfo;
  const c = b.getExpressionInfo(second.shift) as b.ConstInfo;
  if (
    a.id !== b.ConstId ||
    c.id !== b.ConstId ||
    (((a.value as number) + (c.value as number)) & 63) !== 0
  )
    return;
  const saved = b.getExpressionInfo(first.vec) as b.LocalSetInfo;
  const read = b.getExpressionInfo(second.vec) as b.LocalGetInfo;
  if (
    saved.id !== b.LocalSetId ||
    !saved.isTee ||
    read.id !== b.LocalGetId ||
    saved.index !== read.index ||
    saved.index === state.index
  )
    return;
  const sum = binary(saved.value, b.AddVecI64x2);
  if (!sum) return;
  for (const [prior, term] of [
    [sum.left, sum.right],
    [sum.right, sum.left],
  ]) {
    const source = b.getExpressionInfo(prior) as b.LocalGetInfo;
    if (source.id !== b.LocalGetId || source.index !== state.index) continue;
    const input = product(term);
    if (!input) continue;
    const load = b.getExpressionInfo(input.x) as b.LoadInfo;
    if (
      load.id !== b.LoadId ||
      load.bytes !== 16 ||
      load.isAtomic ||
      load.offset < 0 ||
      load.offset > 0xfffffff7 ||
      ![b.LocalGetId, b.ConstId].includes(b.getExpressionId(load.ptr))
    )
      continue;
    const shift = first.op === b.ShlVecI64x2 ? a : c;
    return {
      state: state.index,
      sum: saved.index,
      load,
      factor: input.factor,
      scale: output.factor,
      distance: (shift.value as number) & 63,
    };
  }
  return undefined;
}

function counter(expr: number): boolean {
  const n = b.getExpressionInfo(expr);
  switch (n.id) {
    case b.LocalGetId:
    case b.ConstId:
      return n.type === b.i32;
    case b.LocalSetId:
      return counter((n as b.LocalSetInfo).value);
    case b.BinaryId: {
      const { left, right } = n as b.BinaryInfo;
      return n.type === b.i32 && counter(left) && counter(right);
    }
    default:
      return false;
  }
}

export function lowerWordRecurrences(
  m: b.Module,
  func: number,
  expr: number,
): number {
  const loop = b.getExpressionInfo(expr) as b.LoopInfo;
  if (
    m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory) ||
    !m.hasMemory() ||
    m.getMemoryInfo().shared ||
    b.getExpressionId(loop.body) !== b.BlockId
  )
    return expr;
  const body = b.getExpressionInfo(loop.body) as b.BlockInfo;
  const steps = body.children;
  if (body.type !== b.none || steps.length < 3) return expr;
  const back = b.getExpressionInfo(steps[steps.length - 1]) as b.BreakInfo;
  if (
    back.id !== b.BreakId ||
    back.name !== loop.name ||
    back.value ||
    !back.condition
  )
    return expr;
  const a = recurrence(steps[0]),
    c = recurrence(steps[1]);
  if (!a || !c || new Set([a.state, a.sum, c.state, c.sum]).size !== 4)
    return expr;

  if (!counter(back.condition) || !steps.slice(2, -1).every(counter))
    return expr;

  const init: number[] = [],
    updates: number[] = [],
    finish: number[] = [];
  const word = (slot: number) => m.local.get(slot, b.i64);
  const pack = (lo: number, hi: number) =>
    m.i64x2.replace_lane(m.i64x2.splat(word(lo)), 1, word(hi));
  for (const r of [a, c]) {
    const states: number[] = [],
      sums: number[] = [];
    for (const lane of [0, 1]) {
      const state = raw._BinaryenFunctionAddVar(func, b.i64);
      const sum = raw._BinaryenFunctionAddVar(func, b.i64);
      states.push(state);
      sums.push(sum);
      init.push(
        m.local.set(
          state,
          m.i64x2.extract_lane(m.local.get(r.state, b.v128), lane),
        ),
      );
      const scalar = (e: number) =>
        m.i64x2.extract_lane(m.copyExpression(e), lane);
      const load = m.i64.load(
        r.load.offset + 8 * lane,
        Math.min(8, r.load.align),
        m.copyExpression(r.load.ptr),
      );
      const next = m.i64.add(word(state), m.i64.mul(load, scalar(r.factor)));
      const rotated = m.i64.rotl(
        m.local.tee(sum, next, b.i64),
        m.i64.const(r.distance),
      );
      updates.push(m.local.set(state, m.i64.mul(rotated, scalar(r.scale))));
    }
    finish.push(
      m.local.set(r.state, pack(states[0], states[1])),
      m.local.set(r.sum, pack(sums[0], sums[1])),
    );
  }
  const run = m.loop(
    loop.name,
    m.block(body.name, [...updates, ...steps.slice(2)]),
  );
  return m.block(null, [...init, run, ...finish]);
}
