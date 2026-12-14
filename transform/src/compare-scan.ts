import b from "assemblyscript/binaryen";

function as<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}

const local = (expr: number) => as<b.LocalGetInfo>(expr, b.LocalGetId)?.index;
const masks = new Map([
  [b.BitmaskVecI8x16, 8], [b.BitmaskVecI16x8, 16], [b.BitmaskVecI32x4, 32], [b.BitmaskVecI64x2, 64],
  [b.AnyTrueVec128, 0],
]);
const comparisons = new Map([
  [b.NeVecI8x16, 8], [b.NeVecI16x8, 16], [b.NeVecI32x4, 32], [b.NeVecI64x2, 64],
  [b.XorVec128, 0],
]);
const allLanes = new Map([
  [b.AllTrueVecI8x16, 8], [b.AllTrueVecI16x8, 16], [b.AllTrueVecI32x4, 32], [b.AllTrueVecI64x2, 64],
]);
const equality = new Map([
  [b.EqVecI8x16, 8], [b.EqVecI16x8, 16], [b.EqVecI32x4, 32], [b.EqVecI64x2, 64],
]);

function mismatchComparison(expr: number): b.BinaryInfo | undefined {
  const test = as<b.UnaryInfo>(expr, b.UnaryId);
  const maskWidth = test && masks.get(test.op);
  if (test && maskWidth !== undefined) {
    const pred = as<b.BinaryInfo>(test.value, b.BinaryId);
    const compareWidth = pred && comparisons.get(pred.op);
    return compareWidth !== undefined && maskWidth <= compareWidth ? pred : undefined;
  }
  let positive = test?.op === b.EqZInt32 ? test.value : 0;
  if (!positive) {
    const zero = as<b.BinaryInfo>(expr, b.BinaryId);
    if (zero?.op === b.EqInt32) {
      if (as<b.ConstInfo>(zero.right, b.ConstId)?.value === 0) positive = zero.left;
      else if (as<b.ConstInfo>(zero.left, b.ConstId)?.value === 0) positive = zero.right;
    }
  }
  const all = as<b.UnaryInfo>(positive, b.UnaryId);
  if (!all) return;
  const width = allLanes.get(all.op);
  if (width === undefined) return;
  const compare = as<b.BinaryInfo>(all.value, b.BinaryId);
  // Larger all_true lanes could contain a mix of equal and unequal
  // sublanes. Such a test is not a full-vector equality check.
  return compare && (equality.get(compare.op) ?? 0) >= width ? compare : undefined;
}

export type CompareScanSchedule = "simd" | "mixed" | "offset" | "end-index";

/** Compare four blocks before extracting a lane mask to locate a mismatch. */
export function groupCompareScan(m: b.Module, func: number, expr: number, schedule: CompareScanSchedule): number {
  const loop = as<b.LoopInfo>(expr, b.LoopId);
  if (!loop || loop.type !== b.none) return expr;
  const guard = as<b.IfInfo>(loop.body, b.IfId);
  const condition = guard && as<b.BinaryInfo>(guard.condition, b.BinaryId);
  if (!condition || guard.ifFalse || condition.op !== b.LtUInt32) return expr;
  const cursorIndex = local(condition.left), endIndex = local(condition.right);
  if (cursorIndex === undefined || endIndex === undefined || cursorIndex === endIndex) return expr;
  const cursor: number = cursorIndex, end: number = endIndex;

  const work = as<b.BlockInfo>(guard.ifTrue, b.BlockId);
  if (!work || work.children.length < 3 || work.children.length > 4) return expr;
  const [check, ...tail] = work.children;
  const retry = as<b.BreakInfo>(tail.pop()!, b.BreakId);
  const hit = as<b.IfInfo>(check, b.IfId);
  if (!retry || retry.name !== loop.name || retry.condition || retry.value || !hit || hit.ifFalse ||
      !as<b.ReturnInfo>(hit.ifTrue, b.ReturnId)) return expr;
  const advanced = new Set<number>();
  for (const step of tail) {
    const set = as<b.LocalSetInfo>(step, b.LocalSetId);
    const add = set && as<b.BinaryInfo>(set.value, b.BinaryId);
    if (!set || set.isTee || set.index === end || advanced.has(set.index) ||
        !add || add.op !== b.AddInt32 || local(add.left) !== set.index ||
        as<b.ConstInfo>(add.right, b.ConstId)?.value !== 16) return expr;
    advanced.add(set.index);
  }
  if (!advanced.has(cursor)) return expr;

  const saved = as<b.LocalSetInfo>(hit.condition, b.LocalSetId);
  if (saved && (!saved.isTee || advanced.has(saved.index) || saved.index === end)) return expr;
  const pred = mismatchComparison(saved?.value ?? hit.condition);
  if (!pred) return expr;

  const get = (i: number) => m.local.get(i, b.i32);
  const extended = (i: number) => m.i64.extend_u(get(i));
  const advanceBy = (i: number, bytes: number) => m.local.set(i, m.i32.add(get(i), m.i32.const(bytes)));
  const span = 64;
  function address(loadExpr: number) {
    const tee = as<b.LocalSetInfo>(loadExpr, b.LocalSetId);
    if (tee && !tee.isTee) return;
    const load = as<b.LoadInfo>(tee?.value ?? loadExpr, b.LoadId);
    if (!load || load.type !== b.v128 || load.bytes !== 16 || load.isAtomic) return;
    const savedVector = tee?.index;
    const at = load.offset >>> 0;
    if (at > 0xffffffff - span) return;
    const direct = local(load.ptr);
    if (direct !== undefined && advanced.has(direct)) {
      const distance = m.i64.sub(extended(end), extended(cursor));
      const bound = direct === cursor ? extended(end) : m.i64.add(extended(direct), distance);
      return { load, at, bound, direct, saved: savedVector };
    }
    if (advanced.size !== 1) return;
    const add = as<b.BinaryInfo>(load.ptr, b.BinaryId);
    if (!add || add.op !== b.AddInt32) return;
    const a = local(add.left), c = local(add.right);
    const base = a === cursor ? c : c === cursor ? a : undefined;
    if (base === undefined || advanced.has(base) || base === saved?.index) return;
    return { load, at, bound: m.i64.add(extended(end), extended(base)), direct, saved: savedVector };
  }
  const left = address(pred.left), right = address(pred.right);
  if (!left || !right || (advanced.size > 1 && left.direct === right.direct)) return expr;
  if (m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory) || m.getMemoryInfo().shared) return expr;

  type Stream = NonNullable<ReturnType<typeof address>>;
  const dual = advanced.size === 2;
  const offset = dual && schedule === "offset";
  const endRelative = dual && schedule === "end-index";
  const position = offset || endRelative ? raw._BinaryenFunctionAddVar(func, b.i32) : undefined;
  const other = left.direct === cursor ? right.direct : left.direct;
  const captures = new Map([left, right].filter(stream => stream.saved !== undefined)
    .map(stream => [stream, raw._BinaryenFunctionAddVar(func, b.v128)]));
  function pointer(stream: Stream) {
    if (position === undefined || stream.direct === undefined) return m.copyExpression(stream.load.ptr);
    if (endRelative) return m.i32.add(get(stream.direct), get(position));
    return stream.direct === cursor ? get(cursor) : m.i32.add(get(cursor), get(position));
  }
  const vector = (stream: Stream, offset: number) => {
    const load = m.v128.load(stream.at + offset, stream.load.align, pointer(stream));
    const capture = captures.get(stream);
    return offset === span - 16 && capture !== undefined ? m.local.tee(capture, load, b.v128) : load;
  };
  const word = (stream: Stream, offset: number) =>
    m.i64.load(stream.at + offset, Math.min(stream.load.align, 8), pointer(stream));
  const xorVector = (offset: number) => m.v128.xor(vector(left, offset), vector(right, offset));
  const xorWord = (offset: number) => m.i64.xor(word(left, offset), word(right, offset));
  const low = m.v128.or(xorVector(0), xorVector(16));
  const clean = schedule === "mixed" && !captures.size
    ? m.i32.eqz(m.i32.or(m.v128.any_true(low), m.i64.ne(
      m.i64.or(m.i64.or(xorWord(32), xorWord(40)), m.i64.or(xorWord(48), xorWord(56))), m.i64.const(0))))
    : m.i32.eqz(m.v128.any_true(m.v128.or(low, m.v128.or(xorVector(32), xorVector(48)))));
  const fits = (stream: Stream) => m.i64.le_u(
    m.i64.add(stream.bound, m.i64.const(stream.at)),
    m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16)),
  );
  const enough = (size: number) => m.i32.le_u(get(cursor), m.i32.sub(get(end), m.i32.const(size)));
  const entrySize = span + 16;
  const range = m.i32.and(m.i32.ge_u(get(end), m.i32.const(entrySize)), enough(entrySize));
  // Evaluate the first block before inspecting bulk memory bounds. A
  // mismatch there can return even when a later block would trap.
  const first = [m.copyExpression(check), ...tail.map(step => m.copyExpression(step))];
  const label = loop.name + "-as-simd-compare";
  const maskUpdate = saved ? [m.local.set(saved.index, m.i32.const(0))] : [];
  // A successful group leaves the captured inputs at its final block.
  // Failure leaves publication to the original ordered loop.
  for (const [stream, slot] of captures) maskUpdate.push(m.local.set(stream.saved!, m.local.get(slot, b.v128)));
  let grouped: number;
  if (endRelative && position !== undefined) {
    // A negative index walks both inputs up to the same complete-group
    // boundary. It stops at zero, or still points at the mismatching
    // group when the loop exits early.
    const rounded = m.i32.and(m.i32.sub(get(end), get(cursor)), m.i32.const(-span));
    const seed = m.local.set(position, m.i32.sub(m.i32.const(0), rounded));
    const indices = [...advanced];
    const move = (index: number, op: "add" | "sub") =>
      m.local.set(index, m.i32[op](get(index), get(position)));
    grouped = m.block(null, [
      seed,
      ...indices.map(index => move(index, "sub")),
      m.loop(label, m.if(clean, m.block(null, [...maskUpdate,
        m.br(label, m.local.tee(position, m.i32.add(get(position), m.i32.const(span)), b.i32)),
      ]))),
      ...indices.map(index => move(index, "add")),
    ]);
  } else {
    const pointers = offset ? [cursor] : [...advanced];
    const updates = [...pointers.map(index => advanceBy(index, span)), ...maskUpdate];
    grouped = m.loop(label, m.if(enough(span), m.if(clean, m.block(null, [...updates, m.br(label)]))));
    if (offset && position !== undefined && other !== undefined) {
      grouped = m.block(null, [
        m.local.set(position, m.i32.sub(get(other), get(cursor))),
        grouped,
        m.local.set(other, m.i32.add(get(cursor), get(position))),
      ]);
    }
  }
  const run = m.if(m.i32.and(fits(left), fits(right)), grouped);
  return m.block(null, [m.if(range, m.block(null, [...first, run])), expr]);
}

const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
};
