import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { integerConstantValue } from "./swar.js";

const raw = b as unknown as {
  _BinaryenFunctionAddVar(fn: number, type: number): number;
  _BinaryenIfSetIfTrue(expr: number, branch: number): void;
  _BinaryenIfSetIfFalse(expr: number, branch: number): void;
};

function node<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}

function increment(expr: number, step: number) {
  const set = node<b.LocalSetInfo>(expr, b.LocalSetId);
  const add = set && !set.isTee && binary(set.value, b.AddInt32);
  return add && local(add.left) === set.index && constant(add.right, step) ? set.index : undefined;
}

function backedge(expr: number, label: string): boolean {
  const branch = node<b.BreakInfo>(expr, b.BreakId);
  return !!branch && branch.name === label && !branch.condition && !branch.value;
}

function offsetLoad(expr: number, position: number, scale: number) {
  const load = node<b.LoadInfo>(expr, b.LoadId);
  if (!load || load.type !== b.i64 || load.bytes !== 8 || load.isAtomic || load.offset) return;
  const add = binary(load.ptr, b.AddInt32);
  if (!add) return;
  const index = (value: number) => {
    if (!scale) return local(value) === position;
    const shift = binary(value, b.ShlInt32);
    return !!shift && local(shift.left) === position && constant(shift.right, scale);
  };
  const base = index(add.left) ? local(add.right) : index(add.right) ? local(add.left) : undefined;
  if (base === undefined || base === position) return;
  return { load, base };
}

function maskedLoad(condition: number, cleanBranch: boolean, position: number, scale: number) {
  const not = node<b.UnaryInfo>(condition, b.UnaryId);
  const compare = not?.op === b.EqZInt32 && cleanBranch ? binary(not.value, b.NeInt64) :
    binary(condition, cleanBranch ? b.EqInt64 : b.NeInt64);
  const zero = cleanBranch && not?.op === b.EqZInt64 ? not.value :
    compare && integerConstantValue(compare.right, 64) === 0n ? compare.left : 0;
  if (!zero) return;
  const savedMask = node<b.LocalSetInfo>(zero, b.LocalSetId);
  const and = binary(savedMask?.isTee ? savedMask.value : zero, b.AndInt64);
  if (!and) return;
  const mask = integerConstantValue(and.right, 64);
  const word = node<b.LocalSetInfo>(and.left, b.LocalSetId);
  const source = word?.isTee && offsetLoad(word.value, position, scale);
  if (!mask || !source || !word || savedMask?.index === word.index) return;
  return { ...source, word: word.index, mask };
}

export type CleanWordSetting = "4" | "8" | "16" | "entry8";

export function cleanWordSetting(): CleanWordSetting | undefined {
  const setting = process.env["AS_SIMD_SWAR_CLEAN_RUNS"];
  if (setting === "4" || setting === "8" || setting === "16" || setting === "entry8") return setting;
  return undefined;
}

/** Combine adjacent reads on the clean path of a bounded private-memory word loop. */
export function groupCleanWords(m: b.Module, fn: number, expr: number, setting: CleanWordSetting): number {
  if (!m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory)) return expr;
  const loop = node<b.LoopInfo>(expr, b.LoopId);
  const guard = loop && node<b.IfInfo>(loop.body, b.IfId);
  const bound = guard && !guard.ifFalse && binary(guard.condition, b.LeSInt32);
  if (!loop || !guard || !bound || loop.type !== b.none) return expr;
  const limit = local(bound.right);
  const advance = binary(bound.left, b.AddInt32);
  if (limit === undefined || !advance) return expr;
  const position = local(advance.left);
  const unit = constant(advance.right, 8) ? 8 : constant(advance.right, 4) ? 4 : 0;
  if (position === undefined || position === limit || !unit) return expr;
  const work = node<b.BlockInfo>(guard.ifTrue, b.BlockId);
  if (!work || work.children.length < 3) return expr;
  const first = work.children[0];
  const set = node<b.LocalSetInfo>(first, b.LocalSetId);
  const cleanBranch = !set;
  const dispatchExpr = set && !set.isTee ? set.value : first;
  const dispatch = node<b.IfInfo>(dispatchExpr, b.IfId);
  if (!dispatch) return expr;
  const source = maskedLoad(dispatch.condition, cleanBranch, position, unit === 4 ? 1 : 0);
  if (!source || source.base === limit) return expr;

  let total: number | undefined;
  let clean: b.BlockInfo | undefined;
  if (cleanBranch) {
    clean = node<b.BlockInfo>(dispatch.ifTrue, b.BlockId);
    if (dispatch.ifFalse || !clean || clean.name || clean.children.length !== 3) return expr;
    total = increment(clean.children[0], unit);
    if (total === undefined || total === position || total === limit || total === source.base ||
        increment(clean.children[1], unit) !== position || !backedge(clean.children[2], loop.name)) return expr;
  } else if (!set || set.isTee || set.index === position || set.index === limit || set.index === source.base ||
      local(dispatch.ifFalse) !== set.index || work.children.length !== 3 ||
      increment(work.children[1], unit) !== position || !backedge(work.children[2], loop.name)) return expr;

  const group = setting === "entry8" ? 8 : Number(setting);
  const units = group * unit;
  const retry = raw._BinaryenFunctionAddVar(fn, b.i32);
  const cursor = raw._BinaryenFunctionAddVar(fn, b.i32);
  const last = raw._BinaryenFunctionAddVar(fn, b.i64);
  const i32 = (value: number) => m.i32.const(value);
  const get = (index: number) => m.local.get(index, b.i32);
  const remain = () => m.i32.sub(get(limit), get(position));
  // The dispatch already accepted the word at position. The first new load is one word ahead.
  const enough = () => m.i32.ge_s(remain(), i32(units + unit));
  // Widen before checking the span so neither address arithmetic nor page counts wrap.
  const inBounds = () => m.i64.le_u(
    m.i64.add(m.i64.extend_u(get(cursor)),
      m.i64.shl(m.i64.extend_u(remain()), m.i64.const(unit === 4 ? 1 : 0))),
    m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16)),
  );
  const loads = Array.from({ length: group }, (_, index) => {
    const load = m.i64.load(8 * (index + 1), 1, get(cursor));
    return index === group - 1 ? m.local.tee(last, load, b.i64) : load;
  });
  const label = loop.name + "-as-simd-clean-words";
  const doScan = m.loop(label, m.if(enough(), m.if(
    m.i64.eq(m.i64.and(loads.reduce((a, b) => m.i64.or(a, b)), m.i64.const(source.mask)), m.i64.const(0)),
    m.block(null, [
      m.local.set(source.word, m.local.get(last, b.i64)),
      m.local.set(cursor, m.i32.add(get(cursor), i32(group * 8))),
      m.local.set(position, m.i32.add(get(position), i32(units))),
      ...(total === undefined ? [] : [m.local.set(total, m.i32.add(get(total), i32(units)))]),
      m.br(label),
    ]),
  )));
  const entry = setting === "entry8";
  const eligible = entry ? m.i32.eqz(get(retry)) : m.i32.ge_u(get(position), get(retry));
  const groupLoop = m.if(m.i32.and(eligible,
    m.i32.and(m.i32.ge_s(get(position), i32(0)), m.i32.and(m.i32.ge_s(get(limit), get(position)), enough()))),
    m.block(null, [
      m.local.set(cursor, m.copyExpression(source.load.ptr)),
      m.if(inBounds(), doScan),
      m.local.set(retry, entry ? i32(1) : m.i32.add(get(position), i32(256))),
    ]));
  if (clean) {
    raw._BinaryenIfSetIfTrue(first, m.block(null, [clean.children[0], groupLoop, ...clean.children.slice(1)]));
  } else {
    raw._BinaryenIfSetIfFalse(dispatchExpr, m.block(null, [groupLoop, dispatch.ifFalse], b.i32));
  }
  return m.block(null, [m.local.set(retry, i32(0)), expr]);
}
