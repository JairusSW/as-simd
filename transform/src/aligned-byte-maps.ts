import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { integerSplat } from "./integer-splat.js";
import { ExpressionRewriter } from "./visitor.js";

const byteOps = new Set([
  b.AddVecI8x16, b.SubVecI8x16, b.AddSatSVecI8x16, b.AddSatUVecI8x16,
  b.SubSatSVecI8x16, b.SubSatUVecI8x16, b.AvgrUVecI8x16,
  b.MinSVecI8x16, b.MinUVecI8x16, b.MaxSVecI8x16, b.MaxUVecI8x16,
  b.EqVecI8x16, b.NeVecI8x16, b.LtSVecI8x16, b.LtUVecI8x16,
  b.LeSVecI8x16, b.LeUVecI8x16, b.GtSVecI8x16, b.GtUVecI8x16,
  b.GeSVecI8x16, b.GeUVecI8x16, b.AndVec128, b.AndNotVec128, b.OrVec128, b.XorVec128,
]);
const unaryBytes = new Set([b.AbsVecI8x16, b.NegVecI8x16, b.NotVec128]);

class ByteOffset extends ExpressionRewriter {
  constructor(m: b.Module, private readonly cursors: ReadonlySet<number>, private readonly position: number,
    private readonly displacement = 0) {
    super(m);
  }

  copy(store: number): number {
    return this.visit(this.module.copyExpression(store));
  }

  protected rewrite(expr: number): number {
    const index = local(expr);
    if (index === undefined || !this.cursors.has(index)) return expr;
    const m = this.module;
    const position = m.local.get(this.position, b.i32);
    return m.i32.add(expr, this.displacement ? m.i32.add(position, m.i32.const(this.displacement)) : position);
  }
}

/** For disjoint byte maps, overlapping edge stores can cover the unaligned ends. */
export function alignByteMap(m: b.Module, func: number, body: readonly number[], count: number, saved: number,
  label: string, { width, minBlocks, maxSources }: { width: number; minBlocks: number; maxSources: number },
  fallback: () => number): number {
  if (!m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory)) return 0;
  const store = b.getExpressionInfo(body[0]) as b.StoreInfo;
  if (store.id !== b.StoreId || store.isAtomic || store.offset || store.bytes !== 16 ||
      b.getExpressionType(store.value) !== b.v128) return 0;
  const dst = local(store.ptr);
  if (dst === undefined) return 0;
  const cursors = new Set<number>();
  for (const update of body.slice(1)) {
    if (b.getExpressionId(update) !== b.LocalSetId) return 0;
    const set = b.getExpressionInfo(update) as b.LocalSetInfo;
    const add = binary(set.value, b.AddInt32);
    if (set.isTee || set.index === count || set.index === saved || cursors.has(set.index) ||
        !add || local(add.left) !== set.index || !constant(add.right, 16)) return 0;
    cursors.add(set.index);
  }
  if (!cursors.has(dst)) return 0;
  const sources = new Set<number>();
  function readsBytes(expr: number): boolean {
    const n = b.getExpressionInfo(expr);
    if (n.type !== b.v128) return false;
    if (integerSplat(m, expr, 8) !== undefined) return true;
    if (n.id === b.LoadId) {
      const load = n as b.LoadInfo;
      const src = local(load.ptr);
      if (load.isAtomic || load.bytes !== 16 || load.offset || src === undefined || src === dst ||
          !cursors.has(src)) return false;
      sources.add(src);
      return true;
    }
    if (n.id === b.UnaryId) {
      const op = n as b.UnaryInfo;
      return unaryBytes.has(op.op) && readsBytes(op.value);
    }
    if (n.id !== b.BinaryId) return false;
    const op = n as b.BinaryInfo;
    return byteOps.has(op.op) && readsBytes(op.left) && readsBytes(op.right);
  }
  if (!readsBytes(store.value) || !sources.size || sources.size > maxSources) return 0;

  const raw = b as unknown as { _BinaryenFunctionAddVar(f: number, type: number): number };
  const slot = (type: number) => raw._BinaryenFunctionAddVar(func, type);
  const [position, last] = Array.from({ length: 2 }, () => slot(b.i32));
  const [bytes, limit] = Array.from({ length: 2 }, () => slot(b.i64));
  const c = (value: number) => m.i32.const(value);
  const get = (index: number) => m.local.get(index, b.i32);
  const length = () => m.local.get(bytes, b.i64);
  const address = (index: number) => m.i64.extend_u(get(index));
  const end = (index: number) => m.i64.add(address(index), length());
  const fits = (index: number) => m.i64.le_u(end(index), m.local.get(limit, b.i64));
  const phase = () => m.i32.and(get(dst), c(15));
  let safe = m.i32.and(fits(dst), m.i64.lt_u(length(), m.i64.const(0x100000000n)));
  for (const src of sources) {
    const samePhase = m.i32.eq(m.i32.and(get(src), c(15)), phase());
    const apart = m.i32.or(m.i64.le_u(end(dst), address(src)), m.i64.le_u(end(src), address(dst)));
    safe = m.i32.and(safe, m.i32.and(fits(src), m.i32.and(samePhase, apart)));
  }
  const guard = m.if(m.i32.and(m.i32.ge_u(get(count), c(minBlocks)), m.i32.ne(phase(), c(0))), m.block(null, [
    m.local.set(bytes, m.i64.shl(m.i64.extend_u(get(count)), m.i64.const(4))),
    m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
    safe,
  ], b.i32), c(0));
  const entry = label + "-as-simd-aligned";
  const group = entry + "-group";
  const run = (name: string, vectors: number) => {
    const ahead = (vectors - 1) * 16;
    const enough = () => m.i32.le_u(get(position), m.i32.sub(get(last), c(ahead)));
    const steps = Array.from({ length: vectors }, (_, i) =>
      new ByteOffset(m, cursors, position, i * 16).copy(body[0]));
    return m.if(enough(), m.loop(name, m.block(null, [...steps,
      m.local.set(position, m.i32.add(get(position), c(vectors * 16))), m.br(name, enough()),
    ])));
  };
  const fast = m.block(null, [
    m.copyExpression(body[0]),
    m.local.set(position, m.i32.sub(c(16), phase())),
    m.local.set(last, m.i32.sub(m.i32.wrap(length()), c(16))),
    run(group, width), run(entry + "-tail", 1),
    new ByteOffset(m, cursors, last).copy(body[0]),
    ...[...cursors].map(index => m.local.set(index, m.i32.add(get(index), m.i32.wrap(length())))),
    m.local.set(saved, c(0)), m.local.set(count, c(-1)),
  ]);
  return m.if(guard, fast, fallback());
}
