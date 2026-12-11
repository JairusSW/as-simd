import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { ExpressionRewriter } from "./visitor.js";

function node<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}

function vectorLoads(value: number): b.LoadInfo[] | undefined {
  const loads: b.LoadInfo[] = [];
  function pure(expr: number): boolean {
    const n = b.getExpressionInfo(expr);
    if (n.id === b.ConstId) return true;
    if (n.type !== b.v128) return false;
    switch (n.id) {
      case b.LocalGetId:
        return true;
      case b.LoadId: {
        const input = n as b.LoadInfo;
        if (loads.length >= 2 || input.isAtomic || input.bytes !== 16 || input.offset) return false;
        loads.push(input);
        return true;
      }
      case b.UnaryId:
        return pure((n as b.UnaryInfo).value);
      case b.SIMDShiftId: {
        const shift = n as b.SIMDShiftInfo;
        return b.getExpressionId(shift.shift) === b.ConstId && pure(shift.vec);
      }
      case b.BinaryId:
      case b.SIMDShuffleId: {
        const pair = n as b.BinaryInfo;
        return pure(pair.left) && pure(pair.right);
      }
      default:
        return false;
    }
  }
  return pure(value) && loads.length ? loads : undefined;
}

function scale(expr: number, index: number): boolean {
  const shift = binary(expr, b.ShlInt32);
  return !!shift && local(shift.left) === index && constant(shift.right, 4);
}

function mapLoop(init: number, expr: number) {
  const zero = node<b.LocalSetInfo>(init, b.LocalSetId);
  const loop = node<b.LoopInfo>(expr, b.LoopId);
  if (!zero || zero.isTee || !constant(zero.value, 0) || !loop) return;
  const index = zero.index;
  const guard = node<b.IfInfo>(loop.body, b.IfId);
  if (!guard || guard.ifFalse) return;
  const bound = binary(guard.condition, b.LtUInt32);
  if (!bound || local(bound.left) !== index) return;
  const blocks = local(bound.right);
  if (blocks === undefined) return;
  const body = node<b.BlockInfo>(guard.ifTrue, b.BlockId);
  if (body?.children.length !== 3) return;
  const [write, increment, jump] = body.children;
  const next = node<b.LocalSetInfo>(increment, b.LocalSetId);
  const add = next && binary(next.value, b.AddInt32);
  const back = node<b.BreakInfo>(jump, b.BreakId);
  if (!next || next.isTee || next.index !== index || !add || local(add.left) !== index ||
      !constant(add.right, 1) || back?.name !== loop.name || back.value || back.condition) return;

  const store = node<b.StoreInfo>(write, b.StoreId);
  if (!store || store.isAtomic || store.bytes !== 16 || store.offset) return;
  const address = binary(store.ptr, b.AddInt32);
  if (!address) return;
  const dst = local(address.left);
  const offset = node<b.LocalSetInfo>(address.right, b.LocalSetId);
  if (dst === undefined || (offset ? !offset.isTee || !scale(offset.value, index) : !scale(address.right, index))) return;
  const loads = vectorLoads(store.value);
  if (!loads) return;
  const sources: number[] = [];
  for (const load of loads) {
    const read = binary(load.ptr, b.AddInt32);
    if (!read) return;
    const src = local(read.left);
    if (src === undefined || (offset ? local(read.right) !== offset.index : !scale(read.right, index))) return;
    sources.push(src);
  }
  return { label: loop.name, blocks, sources, dst, index, offset: offset?.index, value: store.value };
}

type MapLoop = NonNullable<ReturnType<typeof mapLoop>>;

function loopLocals(stages: readonly MapLoop[]) {
  const indices = new Set(stages.map(stage => stage.index));
  const offsets = new Set(stages.flatMap(stage => stage.offset === undefined ? [] : [stage.offset]));
  return { indices, offsets };
}

function invariantBases(stages: readonly MapLoop[]): boolean {
  const { indices, offsets } = loopLocals(stages);
  const { blocks, dst } = stages[0];
  const invariants = new Set([blocks, dst, ...stages.flatMap(stage => stage.sources)]);
  return ![...indices].some(n => invariants.has(n) || offsets.has(n)) &&
    ![...offsets].some(n => invariants.has(n));
}

class SubstituteLoad extends ExpressionRewriter {
  replace(value: number, privateLoads: readonly number[]): number {
    this.replacements = privateLoads;
    this.index = 0;
    return this.visit(this.module.copyExpression(value));
  }
  private replacements: readonly number[] = [];
  private index = 0;
  protected rewrite(expr: number): number {
    return b.getExpressionId(expr) === b.LoadId ? this.replacements[this.index++] : expr;
  }
}

/** Elide the intermediate traffic for adjacent pointwise passes. */
export class VectorMapFusion extends ExpressionRewriter {
  rewrites = 0;

  protected rewrite(expr: number): number {
    const block = node<b.BlockInfo>(expr, b.BlockId);
    if (!block || block.children.length < 4) return expr;
    const { children } = block;
    const merged: number[] = [];
    for (let i = 0; i < children.length; ++i) {
      const first = mapLoop(children[i], children[i + 1]);
      if (!first || !invariantBases([first])) {
        merged.push(children[i]);
        continue;
      }
      const stages = [first];
      for (let j = i + 2; j + 1 < children.length; j += 2) {
        const stage = mapLoop(children[j], children[j + 1]);
        if (!stage || stage.blocks !== first.blocks || stage.dst !== first.dst ||
            stage.sources.filter(src => src === first.dst).length !== 1 ||
            !invariantBases([...stages, stage])) break;
        stages.push(stage);
      }
      if (stages.length === 1) {
        merged.push(children[i]);
        continue;
      }
      const end = i + stages.length * 2;
      merged.push(this.fuse(stages, children.slice(i, end)));
      this.rewrites++;
      i = end - 1;
    }
    return merged.length === children.length ? expr : this.module.block(block.name, merged, block.type);
  }

  private fuse(stages: readonly MapLoop[], original: number[]): number {
    const m = this.module;
    const [first, ...later] = stages;
    const { dst, blocks } = first;
    const { indices, offsets } = loopLocals(stages);
    const api = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };
    const slot = (type: number) => api._BinaryenFunctionAddVar(this.currentFunction, type);
    const auxiliary = new Set(later.flatMap(stage => stage.sources.filter(src => src !== dst)));
    const sources = new Set([...first.sources, ...auxiliary]);
    const inputs = new Map([...sources].map(source => [source, slot(b.i32)]));
    const [output, remaining, saved] = Array.from({ length: 3 }, () => slot(b.i32));
    const span = slot(b.i64), capacity = slot(b.i64);
    const c = (n: number) => m.i32.const(n);
    const get = (n: number) => m.local.get(n, b.i32);
    const extend = (n: number) => m.i64.extend_u(get(n));
    const end = (n: number) => m.i64.add(extend(n), m.local.get(span, b.i64));
    const fits = (n: number) => m.i64.le_u(end(n), m.local.get(capacity, b.i64));
    let safe = [...sources, dst].map(fits).reduce((prev, next) => m.i32.and(prev, next));
    for (const src of new Set(first.sources)) {
      // A backward overlap is safe for the first pass because writes can
      // only affect bytes that this pass no longer needs.
      const independent = m.i32.or(m.i32.le_u(get(dst), get(src)), m.i64.le_u(end(src), extend(dst)));
      safe = m.i32.and(safe, independent);
    }
    for (const src of auxiliary) {
      // Later inputs must be disjoint: they previously observed a completed
      // pass, whereas the fused loop produces each output only as it advances.
      const independent = m.i32.or(m.i64.le_u(end(dst), extend(src)), m.i64.le_u(end(src), extend(dst)));
      safe = m.i32.and(safe, independent);
    }
    const substitute = new SubstituteLoad(m);
    const load = (source: number) => m.v128.load(0, 1, get(inputs.get(source)!));
    let value = substitute.replace(first.value, first.sources.map(load));
    for (const stage of later)
      value = substitute.replace(stage.value, stage.sources.map(src => src === dst ? value : load(src)));
    const label = first.label + "-as-simd-fused-map";
    const loop = m.loop(label, m.block(null, [
      m.local.set(remaining, m.i32.sub(m.local.tee(saved, get(remaining), b.i32), c(1))),
      m.if(get(saved), m.block(null, [
        m.v128.store(0, 1, get(output), value),
        ...[...inputs.values()].map(input => m.local.set(input, m.i32.add(get(input), c(16)))),
        m.local.set(output, m.i32.add(get(output), c(16))),
        m.br(label),
      ])),
    ]));
    const fast = m.block(null, [
      ...[...inputs].map(([source, input]) => m.local.set(input, get(source))),
      m.local.set(output, get(dst)), m.local.set(remaining, get(blocks)), loop,
      ...[...indices].map(n => m.local.set(n, get(blocks))),
      ...[...offsets].map(n => m.local.set(n, m.i32.shl(m.i32.sub(get(blocks), c(1)), c(4)))),
    ]);
    const guard = m.if(m.i32.ge_u(get(blocks), c(8)), m.block(null, [
      m.local.set(span, m.i64.shl(extend(blocks), m.i64.const(4))),
      m.local.set(capacity, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
      safe,
    ], b.i32), c(0));
    return m.if(guard, fast, m.block(null, original));
  }
}
