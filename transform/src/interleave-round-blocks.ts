import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";

const raw = b as unknown as {
  _BinaryenFunctionAddVar(fn: number, type: number): number;
  _BinaryenFunctionSetBody(fn: number, body: number): void;
};
const info = <T extends b.ExpressionInfo>(expr: number, id: number): T | undefined =>
  expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
const local = (expr: number) => info<b.LocalGetInfo>(expr, b.LocalGetId)?.index;
const imm = (expr: number) => info<b.ConstInfo>(expr, b.ConstId)?.value;
const block = (expr: number) => info<b.BlockInfo>(expr, b.BlockId);
const set = (expr: number) => info<b.LocalSetInfo>(expr, b.LocalSetId);

function loopShape(expr: number) {
  const loop = info<b.LoopInfo>(expr, b.LoopId);
  const guard = loop && info<b.IfInfo>(loop.body, b.IfId);
  const test = guard && info<b.BinaryInfo>(guard.condition, b.BinaryId);
  const body = guard && block(guard.ifTrue);
  const jump = body && info<b.BreakInfo>(body.children.at(-1) ?? 0, b.BreakId);
  if (!loop || !test || !body || guard?.ifFalse ||
      !jump || jump.name !== loop.name || jump.condition || jump.value) return;
  const index = local(test.left);
  const bound = imm(test.right);
  if (index === undefined || typeof bound !== "number") return;
  return { name: loop.name, index, bound, comparison: test.op, work: body.children.slice(0, -1) };
}

function increment(expr: number, index: number, delta: number): boolean {
  const write = set(expr);
  const op = write && info<b.BinaryInfo>(write.value, b.BinaryId);
  return !!op && write.index === index && !write.isTee && local(op.left) === index &&
    (op.op === b.AddInt32 && imm(op.right) === delta || op.op === b.SubInt32 && imm(op.right) === -delta);
}

function parity(expr: number, counter: number, phase: number): number | undefined {
  const op = info<b.BinaryInfo>(expr, b.BinaryId);
  if (op?.op === b.AndInt32 && local(op.left) === counter && imm(op.right) === 1) return phase;
  if (op?.op === b.EqInt32 || op?.op === b.NeInt32) {
    const left = parity(op.left, counter, phase);
    const right = imm(op.right);
    if (left !== undefined && typeof right === "number")
      return Number((left === right) === (op.op === b.EqInt32));
  }
  const unary = info<b.UnaryInfo>(expr, b.UnaryId);
  if (unary?.op === b.EqZInt32) {
    const value = parity(unary.value, counter, phase);
    if (value !== undefined) return Number(value === 0);
  }
  return undefined;
}

// A value may only depend on initialized vector locals and non-trapping
// vector instructions. In particular, scalar division, lane loads, calls,
// local writes and control transfers cannot be moved by this pass.
function pureVector(expr: number, read: (index: number) => boolean): boolean {
  if (!expr || b.getExpressionType(expr) !== b.v128) return false;
  const vector = (child: number) => pureVector(child, read);
  switch (b.getExpressionId(expr)) {
    case b.LocalGetId: return read(local(expr)!);
    case b.ConstId: return true;
    case b.UnaryId: return vector((b.getExpressionInfo(expr) as b.UnaryInfo).value);
    case b.BinaryId: {
      const { left, right } = b.getExpressionInfo(expr) as b.BinaryInfo;
      return vector(left) && vector(right);
    }
    case b.SIMDShiftId: {
      const { vec, shift } = b.getExpressionInfo(expr) as b.SIMDShiftInfo;
      return vector(vec) && typeof imm(shift) === "number";
    }
    case b.SIMDShuffleId: {
      const { left, right } = b.getExpressionInfo(expr) as b.SIMDShuffleInfo;
      return vector(left) && vector(right);
    }
    case b.SIMDTernaryId: {
      const { a, b: second, c } = b.getExpressionInfo(expr) as b.SIMDTernaryInfo;
      return vector(a) && vector(second) && vector(c);
    }
    default: return false;
  }
}

interface Stage { index: number; value: number }

function roundStages(work: number[], counter: number, phase: number, state: Set<number>,
                     isVectorLocal: (index: number) => boolean): Stage[] | undefined {
  const ready = new Set(state);
  const stages: Stage[] = [];
  let branches = 0;
  function append(expr: number): boolean {
    if (!expr) return true;
    const list = block(expr);
    // All descendants are checked, including the absence of a branch to
    // a named block whose scope will disappear.
    if (list && list.type === b.none) return list.children.every(append);
    const condition = info<b.IfInfo>(expr, b.IfId);
    if (condition) {
      const selected = parity(condition.condition, counter, phase);
      if (selected === undefined) return false;
      branches++;
      return append(selected ? condition.ifTrue : condition.ifFalse);
    }
    const write = set(expr);
    if (!write || write.isTee || !isVectorLocal(write.index)) return false;
    const sequence = block(write.value);
    if (sequence && !sequence.children.slice(0, -1).every(append)) return false;
    const value = sequence ? sequence.children.at(-1) ?? 0 : write.value;
    if (!pureVector(value, index => ready.has(index))) return false;
    stages.push({ index: write.index, value });
    ready.add(write.index);
    return stages.length <= 48;
  }
  if (work.every(append) && branches && stages.length >= 8) return stages;
  return undefined;
}

class RenameVectorReads extends ExpressionRewriter {
  constructor(module: b.Module, private readonly replace: (index: number) => number) { super(module); }
  copy(expr: number): number { return this.visit(this.module.copyExpression(expr)); }
  protected rewrite(expr: number): number {
    const index = local(expr);
    return index === undefined ? expr : this.replace(index);
  }
}

const columns = [0, 1, 2, 3];
const columnOps = new Set([b.AddVecI32x4, b.SubVecI32x4, b.MulVecI32x4,
  b.AndVec128, b.OrVec128, b.XorVec128, b.AndNotVec128]);
const columnShifts = new Set([b.ShlVecI32x4, b.ShrUVecI32x4, b.ShrSVecI32x4]);

function columnLocal(expr: number): boolean {
  const id = b.getExpressionId(expr);
  if (id === b.LocalGetId) return true;
  const op = info<b.BinaryInfo>(expr, b.BinaryId);
  if (op) return columnOps.has(op.op) && columnLocal(op.left) && columnLocal(op.right);
  const shift = info<b.SIMDShiftInfo>(expr, b.SIMDShiftId);
  return !!shift && columnShifts.has(shift.op) && columnLocal(shift.vec);
}

function permutedColumns({ index, value }: Stage): number[] | undefined {
  const shuffle = info<b.SIMDShuffleInfo>(value, b.SIMDShuffleId);
  if (!shuffle || local(shuffle.left) !== index || local(shuffle.right) !== index) return;
  const order = columns.map(i => (shuffle.mask[4 * i] & 15) >> 2);
  if (new Set(order).size === 4 &&
      shuffle.mask.every((byte, i) => (byte & 15) === 4 * order[i >> 2] + (i & 3))) return order;
  return undefined;
}

function columnSchedule(stages: Stage[], minimumPermutations: number) {
  const layout = new Map<number, number[]>();
  const operations: (Stage & { layout: Map<number, number[]> })[] = [];
  for (const stage of stages) {
    const order = permutedColumns(stage);
    if (order) {
      const previous = layout.get(stage.index) ?? columns;
      layout.set(stage.index, order.map(i => previous[i]));
    } else {
      if (!columnLocal(stage.value)) return;
      operations.push({ ...stage, layout: new Map(layout) });
    }
  }
  // The layout at the backedge and at the output must agree with the
  // transposition at entry. The permutations then cost no instructions.
  if (stages.length - operations.length >= minimumPermutations &&
      [...layout.values()].every(order => order.every((value, i) => value === i))) return operations;
  return undefined;
}

function match(m: b.Module, fn: number, allowOtherWidths: boolean, blocks: number, roundPairs: number,
               transpose: boolean, keepTwoBlockTail = false): boolean {
  const f = b.getFunctionInfo(fn);
  if (!f.body || f.results !== b.none) return false;
  const outer = loopShape(f.body);
  if (!outer || outer.comparison !== b.GeUInt32) return false;
  const { work, index: count, bound: width } = outer;
  if (width !== 4 && !(allowOtherWidths && (width === 2 || width === 8))) return false;
  const group = width * blocks;
  if (group > 24) return false;
  if (work.length !== width * 3 + 5) return false;
  const bytes = width * 16;
  const params = b.expandType(f.params);
  const isVectorLocal = (index: number) => f.vars[index - params.length] === b.v128;
  const init = work.slice(0, width).map(set);
  const state = new Set<number>();
  const original = new Map<number, b.LoadInfo>();
  const inputs: { index: number; load: b.LoadInfo }[] = [];
  let src: number | undefined;
  for (let i = 0; i < width; i++) {
    const save = init[i];
    const load = save && info<b.LoadInfo>(save.value, b.LoadId);
    const copy = set(work[i + width]);
    const address = load && local(load.ptr);
    if (!save || save.isTee || !isVectorLocal(save.index) || original.has(save.index) ||
        !load || load.isAtomic || load.type !== b.v128 || load.bytes !== 16 || load.offset !== i * 16 ||
        address === undefined || (src !== undefined && src !== address) ||
        !copy || copy.isTee || !isVectorLocal(copy.index) || state.has(copy.index) || local(copy.value) !== save.index)
      return false;
    src = address;
    original.set(save.index, load);
    state.add(copy.index);
    inputs.push({ index: copy.index, load });
  }
  if (src === undefined || [...state].some(index => original.has(index))) return false;

  const reset = set(work[width * 2]);
  const rounds = loopShape(work[width * 2 + 1]);
  if (!reset || reset.isTee || imm(reset.value) !== 0 || !rounds || reset.index !== rounds.index ||
      (rounds.comparison !== b.LtSInt32 && rounds.comparison !== b.LtUInt32) ||
      rounds.bound < 4 || rounds.bound > 64 || rounds.bound % 2 ||
      !increment(rounds.work.at(-1) ?? 0, rounds.index, 1)) return false;

  const roundWork = rounds.work.slice(0, -1);
  const first = roundStages(roundWork, rounds.index, 0, state, isVectorLocal);
  const second = roundStages(roundWork, rounds.index, 1, state, isVectorLocal);
  if (!first || !second || [...first, ...second].some(stage => original.has(stage.index))) return false;
  const pairs = rounds.bound % (2 * roundPairs) === 0 ? roundPairs : 1;
  const stages = [...first, ...second];
  // Each state row takes eight shuffles in each direction. Require at
  // least as many round shuffles to disappear as the two transposes add.
  const colSchedule = transpose ?
    columnSchedule(stages, Math.ceil(16 * state.size / (blocks * rounds.bound / 2))) : undefined;
  if (transpose && !colSchedule) return false;

  let dst: number | undefined;
  const stores: b.StoreInfo[] = [];
  for (let i = 0; i < width; i++) {
    const store = info<b.StoreInfo>(work[width * 2 + i + 2], b.StoreId);
    const address = store && local(store.ptr);
    if (!store || store.isAtomic || store.bytes !== 16 || store.offset !== i * 16 ||
        address === undefined || (dst !== undefined && dst !== address) ||
        !pureVector(store.value, index => state.has(index) || original.get(index)?.offset === store.offset)) return false;
    dst = address;
    stores.push(store);
  }
  if (dst === undefined || new Set([count, src, dst, rounds.index]).size !== 4 ||
      !increment(work.at(-3)!, count, -width) || !increment(work.at(-2)!, src, bytes) ||
      !increment(work.at(-1)!, dst, bytes)) return false;

  const touched = new Set([...state, ...first.map(stage => stage.index), ...second.map(stage => stage.index)]);
  if (blocks > 2 && touched.size * blocks > 24) return false;
  const slot = (type: number) => raw._BinaryenFunctionAddVar(fn, type);
  const i32 = (value: number) => m.i32.const(value);
  const get = (index: number) => m.local.get(index, b.i32);
  const wide = (value: number) => m.i64.extend_u(value);
  const span = slot(b.i64), limit = slot(b.i64), inputEnd = slot(b.i64), outputEnd = slot(b.i64);
  const round = slot(b.i32);
  const cursor = [src, dst];
  const lanes = Array.from({ length: blocks }, () => new Map([...touched].map(index => [index, slot(b.v128)])));
  const read = (index: number) => m.local.get(index, b.v128);
  const renames = lanes.map(lane => new RenameVectorReads(m, index => read(lane.get(index)!)));
  const emit = () => colSchedule ? colSchedule.flatMap(({ index, value, layout }) => columns.map(column => {
    const position = (index: number) => lanes[(layout.get(index) ?? columns)[column]].get(index)!;
    const rename = new RenameVectorReads(m, index => read(position(index)));
    return m.local.set(position(index), rename.copy(value));
  })) : stages.flatMap(({ index, value }) =>
    renames.map((rename, i) => m.local.set(lanes[i].get(index)!, rename.copy(value))));
  const interleaved = Array.from({ length: pairs }, emit).flat();

  function transposeStates(): number[] {
    if (!colSchedule) return [];
    const scratch = columns.map(() => slot(b.v128));
    const shuffle = (a: number, c: number, order: number[]) => m.i8x16.shuffle(read(a), read(c),
      order.flatMap(lane => columns.map(byte => 4 * lane + byte)));
    return [...state].flatMap(index => {
      const row = lanes.map(lane => lane.get(index)!);
      // Gather pairs of columns, then join corresponding pairs across
      // all four blocks. The same transpose restores row layout at exit.
      return [
        m.local.set(scratch[0], shuffle(row[0], row[1], [0, 4, 1, 5])),
        m.local.set(scratch[1], shuffle(row[2], row[3], [0, 4, 1, 5])),
        m.local.set(scratch[2], shuffle(row[0], row[1], [2, 6, 3, 7])),
        m.local.set(scratch[3], shuffle(row[2], row[3], [2, 6, 3, 7])),
        m.local.set(row[0], shuffle(scratch[0], scratch[1], [0, 1, 4, 5])),
        m.local.set(row[1], shuffle(scratch[0], scratch[1], [2, 3, 6, 7])),
        m.local.set(row[2], shuffle(scratch[2], scratch[3], [0, 1, 4, 5])),
        m.local.set(row[3], shuffle(scratch[2], scratch[3], [2, 3, 6, 7])),
      ];
    });
  }

  const load = (input: b.LoadInfo, offset: number) => m.v128.load(input.offset + offset, input.align, get(src));
  const groupInputs = lanes.flatMap((lane, i) =>
    inputs.map(input => m.local.set(lane.get(input.index)!, load(input.load, i * bytes))));
  const groupOutputs = lanes.flatMap((lane, i) => stores.map(store => {
    // The source reread is from the corresponding store slot only. For
    // in-place calls no earlier store can clobber that slot.
    const remap = new RenameVectorReads(m, index => {
      const input = original.get(index);
      return input ? load(input, i * bytes) : read(lane.get(index)!);
    });
    return m.v128.store(store.offset + i * bytes, store.align, get(dst), remap.copy(store.value));
  }));

  const suffix = keepTwoBlockTail ? "-wide" : "";
  const body = outer.name + "-interleaved-blocks" + suffix;
  const inner = rounds.name + "-interleaved-rounds" + suffix;
  const pair = m.loop(inner, m.if(m.i32.lt_u(get(round), i32(rounds.bound / (2 * pairs))), m.block(null, [
    ...interleaved,
    m.local.set(round, m.i32.add(get(round), i32(1))),
    m.br(inner),
  ])));
  const fast = m.loop(body, m.if(m.i32.ge_u(get(count), i32(group)), m.block(null, [
    ...groupInputs, ...transposeStates(), m.local.set(round, i32(0)), pair, ...transposeStates(), ...groupOutputs,
    m.local.set(count, m.i32.sub(get(count), i32(group))),
    ...cursor.map(index => m.local.set(index, m.i32.add(get(index), i32(blocks * bytes)))),
    m.br(body),
  ])));

  const get64 = (index: number) => m.local.get(index, b.i64);
  const inBounds = m.i32.and(m.i64.le_u(get64(inputEnd), get64(limit)), m.i64.le_u(get64(outputEnd), get64(limit)));
  const noOverlap = m.i32.or(m.i64.le_u(get64(inputEnd), wide(get(dst))), m.i64.le_u(get64(outputEnd), wide(get(src))));
  const aliasSafe = m.i32.or(m.i32.eq(get(src), get(dst)), noOverlap);
  const preflight = m.block(null, [
    m.local.set(span, m.i64.shl(wide(m.i32.and(get(count), i32(-width))), m.i64.const(4))),
    m.local.set(limit, m.i64.shl(wide(m.memory.size()), m.i64.const(16))),
    m.local.set(inputEnd, m.i64.add(wide(get(src)), get64(span))),
    m.local.set(outputEnd, m.i64.add(wide(get(dst)), get64(span))),
    m.if(m.i32.and(inBounds, aliasSafe), fast),
  ]);
  // Preserve the original two-block schedule for short calls and for a
  // two- or three-block remainder of the wider loop.
  const tail = keepTwoBlockTail && match(m, fn, allowOtherWidths, 2, 1, false)
    ? b.getFunctionInfo(fn).body : f.body;
  raw._BinaryenFunctionSetBody(fn, m.block(null, [m.if(m.i32.ge_u(get(count), i32(group)), preflight), tail]));
  return true;
}

/** Interleave independent copies of a fixed-size, register-only SIMD block loop. */
export function interleaveRoundBlocks(m: b.Module, allowOtherWidths: boolean, blocks = 2, roundPairs = 1,
                                      transpose = false, keepTwoBlockTail = false): Set<number> {
  const rewrites = new Set<number>();
  if (!m.hasMemory() || m.getMemoryInfo().shared ||
      (m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.SharedEverything))) return rewrites;
  for (let i = 0; i < m.getNumFunctions(); i++) {
    const fn = m.getFunctionByIndex(i);
    if (match(m, fn, allowOtherWidths, blocks, roundPairs, transpose, keepTwoBlockTail) ||
        (keepTwoBlockTail && match(m, fn, allowOtherWidths, 2, 1, false))) rewrites.add(fn);
  }
  return rewrites;
}
