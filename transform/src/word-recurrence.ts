import b from "assemblyscript/binaryen";
import { simdTarget } from "./target.js";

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

function cursorUpdate(expr: number, operator: number, stride: number) {
  const update = b.getExpressionInfo(expr) as b.LocalSetInfo;
  if (update.id !== b.LocalSetId) return;
  const arithmetic = binary(update.value, operator);
  if (!arithmetic) return;
  const cursor = b.getExpressionInfo(arithmetic.left) as b.LocalGetInfo;
  const step = b.getExpressionInfo(arithmetic.right) as b.ConstInfo;
  if (cursor.id === b.LocalGetId && cursor.index === update.index &&
      step.id === b.ConstId && step.value === stride) return update;
  return undefined;
}

type Recurrence = NonNullable<ReturnType<typeof recurrence>>;

function recurrenceStripes(
  m: b.Module,
  first: Recurrence,
  second: Recurrence,
  counters: readonly number[],
  back: b.BreakInfo,
  updates: (offset: number) => number[],
  precompute: (width: number, mixed: boolean) => number[],
): number {
  const setting = process.env["AS_SIMD_WORD_RECURRENCE_STRIPES"];
  const early = /^(early|mixed)(2|4)$/.exec(setting ?? "");
  const width = early ? Number(early[2]) : setting === undefined && simdTarget() === "x64" &&
    process.env["AS_SIMD_ENGINE"] === "wago" ? 2 : Number(setting);
  if ((width !== 2 && width !== 4) || counters.length !== 1) return 0;

  const advance = cursorUpdate(counters[0], b.AddInt32, 32);
  const compare = binary(back.condition, b.GeUInt32);
  if (!advance || advance.isTee || !compare) return 0;
  const remaining = cursorUpdate(compare.left, b.SubInt32, 32);
  const minimum = b.getExpressionInfo(compare.right) as b.ConstInfo;
  if (!remaining || !remaining.isTee || advance.index === remaining.index ||
      minimum.id !== b.ConstId || minimum.value !== 32) return 0;
  // This grouping rule needs two consecutive loads from the advancing cursor.
  for (const [lane, r] of [first, second].entries()) {
    const load = b.getExpressionInfo(r.load.ptr) as b.LocalGetInfo;
    if (load.id !== b.LocalGetId || load.index !== advance.index ||
        r.load.offset !== lane * 16) return 0;
  }

  const take = width * 32;
  const cursor = () => m.local.get(advance.index, b.i32);
  const bytes = () => m.local.get(remaining.index, b.i32);
  // Reserve one original iteration to preserve the do-while and all live
  // accumulator and counter values. The complete input span lets the group
  // use literal load offsets even if the unguarded cursor could wrap.
  const room = () => m.i32.ge_u(bytes(), m.i32.const(take + 32));
  const inBounds = () => m.i64.le_u(
    m.i64.add(m.i64.extend_u(cursor()), m.i64.extend_u(bytes())),
    m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16)),
  );
  const label = back.name + "-as-simd-stripes";
  const body = early ? precompute(width, early[1] === "mixed") :
    Array.from({ length: width }, (_, i) => updates(i * 32)).flat();
  body.push(m.local.set(advance.index, m.i32.add(cursor(), m.i32.const(take))));
  body.push(m.local.set(remaining.index, m.i32.sub(bytes(), m.i32.const(take))));
  body.push(m.br(label, room()));
  return m.if(room(), m.if(inBounds(), m.loop(label, m.block(null, body))));
}

export function lowerWordRecurrences(
  m: b.Module,
  func: number,
  expr: number,
): number {
  const loop = b.getExpressionInfo(expr) as b.LoopInfo;
  if (
    m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.SharedEverything) ||
    !m.hasMemory() ||
    m.getMemoryInfo().shared ||
    b.getExpressionId(loop.body) !== b.BlockId
  )
    return expr;
  const body = b.getExpressionInfo(loop.body) as b.BlockInfo;
  const steps = body.children;
  if (body.type !== b.none || steps.length < 2) return expr;
  const back = b.getExpressionInfo(steps[steps.length - 1]) as b.BreakInfo;
  if (
    back.id !== b.BreakId ||
    back.name !== loop.name ||
    back.value ||
    !back.condition
  )
    return expr;
  const recurrences: Recurrence[] = [];
  while (recurrences.length < steps.length - 1) {
    const match = recurrence(steps[recurrences.length]);
    if (!match) break;
    recurrences.push(match);
  }
  const tail = steps.slice(recurrences.length);
  const locals = new Set(recurrences.flatMap(({ state, sum }) => [state, sum]));
  if (recurrences.length < 1 || recurrences.length > 4 || locals.size !== 2 * recurrences.length ||
      !counter(back.condition) || !tail.slice(0, -1).every(counter))
    return expr;

  const init: number[] = [],
    updates: { multiply(offset: number): number; apply(product: number): number }[] = [],
    finish: number[] = [];
  const word = (slot: number) => m.local.get(slot, b.i64);
  const pack = (lo: number, hi: number) =>
    m.i64x2.replace_lane(m.i64x2.splat(word(lo)), 1, word(hi));
  for (const r of recurrences) {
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
      const multiply = (offset: number) => {
        const load = m.i64.load(
          r.load.offset + 8 * lane + offset,
          Math.min(8, r.load.align),
          m.copyExpression(r.load.ptr),
        );
        return m.i64.mul(load, scalar(r.factor));
      };
      const apply = (product: number) => {
        const next = m.i64.add(word(state), product);
        return m.local.set(state, m.i64.mul(
          m.i64.rotl(m.local.tee(sum, next, b.i64), m.i64.const(r.distance)),
          scalar(r.scale),
        ));
      };
      updates.push({ multiply, apply });
    }
    finish.push(
      m.local.set(r.state, pack(states[0], states[1])),
      m.local.set(r.sum, pack(sums[0], sums[1])),
    );
  }
  const lower = (offset: number) => updates.map(update => update.apply(update.multiply(offset)));
  const [a, c] = recurrences;
  const precompute = (width: number, mixed: boolean) => {
    const early: number[] = [];
    const rounds: number[] = [];
    for (let stripe = 0; stripe < width; stripe++) {
      const offset = stripe * 32;
      let vector: number | undefined;
      if (mixed) {
        vector = raw._BinaryenFunctionAddVar(func, b.v128);
        const inputs = m.v128.load(a.load.offset + offset, a.load.align, m.copyExpression(a.load.ptr));
        early.push(m.local.set(vector, m.i64x2.mul(inputs, m.copyExpression(a.factor))));
      }
      for (const [lane, update] of updates.entries()) {
        if (vector !== undefined && lane < 2) {
          rounds.push(update.apply(m.i64x2.extract_lane(m.local.get(vector, b.v128), lane)));
        } else {
          const term = raw._BinaryenFunctionAddVar(func, b.i64);
          early.push(m.local.set(term, update.multiply(offset)));
          rounds.push(update.apply(word(term)));
        }
      }
    }
    // All input products are independent of the four recurrence states.
    // The bounds guard permits hoisting their loads into this first phase.
    return [...early, ...rounds];
  };
  const stripes = recurrences.length === 2
    ? recurrenceStripes(m, a, c, tail.slice(0, -1), back, lower, precompute) : 0;
  const run = m.loop(loop.name, m.block(body.name, [...lower(0), ...tail]));
  return m.block(null, [...init, ...(stripes ? [stripes] : []), run, ...finish]);
}
