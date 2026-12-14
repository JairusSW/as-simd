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
const halfwordOps = new Set([
  b.AddVecI16x8, b.SubVecI16x8, b.MulVecI16x8,
  b.AddSatSVecI16x8, b.AddSatUVecI16x8, b.SubSatSVecI16x8, b.SubSatUVecI16x8,
  b.MinSVecI16x8, b.MinUVecI16x8, b.MaxSVecI16x8, b.MaxUVecI16x8, b.AvgrUVecI16x8,
  b.EqVecI16x8, b.NeVecI16x8, b.LtSVecI16x8, b.LtUVecI16x8, b.LeSVecI16x8, b.LeUVecI16x8,
  b.GtSVecI16x8, b.GtUVecI16x8, b.GeSVecI16x8, b.GeUVecI16x8,
]);
const wordOps = new Set([
  b.AddVecI32x4, b.SubVecI32x4, b.MulVecI32x4, b.MinSVecI32x4, b.MinUVecI32x4, b.MaxSVecI32x4, b.MaxUVecI32x4,
  b.AddVecF32x4, b.SubVecF32x4, b.MulVecF32x4, b.DivVecF32x4,
]);
const extendedWordOps = new Set([
  b.MinVecF32x4, b.MaxVecF32x4, b.EqVecF32x4, b.NeVecF32x4,
  b.LtVecF32x4, b.LeVecF32x4, b.GtVecF32x4, b.GeVecF32x4,
]);
const shiftPeriods = new Map([
  [b.ShlVecI8x16, 1], [b.ShrSVecI8x16, 1], [b.ShrUVecI8x16, 1],
  [b.ShlVecI16x8, 2], [b.ShrSVecI16x8, 2], [b.ShrUVecI16x8, 2],
  [b.ShlVecI32x4, 4], [b.ShrSVecI32x4, 4], [b.ShrUVecI32x4, 4],
  [b.ShlVecI64x2, 8], [b.ShrSVecI64x2, 8], [b.ShrUVecI64x2, 8],
]);

function constantPeriod(m: b.Module, expr: number): number {
  for (const width of [8, 16, 32] as const) {
    if (integerSplat(m, expr, width) !== undefined) return width / 8;
  }
  let n = b.getExpressionInfo(expr);
  if (n.id === b.GlobalGetId) {
    const global = b.getGlobalInfo(m.getGlobal((n as b.GlobalGetInfo).name));
    if (global.mutable || !global.init) return 0;
    n = b.getExpressionInfo(global.init);
  }
  if (n.id === b.UnaryId) {
    const splat = n as b.UnaryInfo;
    if (splat.op === b.SplatVecF32x4 && b.getExpressionId(splat.value) === b.ConstId) return 4;
  }
  const bytes = n.id === b.ConstId ? (n as b.ConstInfo).value : undefined;
  return Array.isArray(bytes) && bytes.every((byte, i) => byte === bytes[i & 7]) ? 8 : 0;
}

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

class ShiftLocals extends ExpressionRewriter {
  constructor(m: b.Module, private readonly shift: number) { super(m); }

  copy(expr: number): number { return this.visit(this.module.copyExpression(expr)); }

  protected rewrite(expr: number): number {
    const m = this.module;
    const n = b.getExpressionInfo(expr);
    if (n.id === b.LocalGetId) return m.local.get((n as b.LocalGetInfo).index + this.shift, n.type);
    if (n.id === b.LocalSetId) {
      const set = n as b.LocalSetInfo;
      const index = set.index + this.shift;
      return set.isTee ? m.local.tee(index, set.value, set.type) : m.local.set(index, set.value);
    }
    return expr;
  }
}

/** Align the interior of a lane map while preserving the original edge bytes. */
export function alignLaneMap(m: b.Module, func: number, body: readonly number[], count: number, saved: number,
  label: string, { width, minBlocks, maxSources, wideLanes, unaryOps, side, unarySide, aliasMode, outline }: {
    width: number; minBlocks: number; maxSources: number; wideLanes: boolean;
    unaryOps: boolean;
    side: "shared" | "load" | "store" | "either"; unarySide?: "store" | "either";
    aliasMode: "disjoint" | "allow" | "require";
    outline?: boolean;
  },
  fallback: () => number, scheduleInterior?: () => number): number {
  if (!m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory)) return 0;
  const store = b.getExpressionInfo(body[0]) as b.StoreInfo;
  if (store.id !== b.StoreId || store.isAtomic || store.offset || store.bytes !== 16 ||
      b.getExpressionType(store.value) !== b.v128) return 0;
  const dst = local(store.ptr);
  if (dst === undefined) return 0;
  const allowInPlace = aliasMode !== "disjoint";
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
  let needsUnary = false;
  // Shifting a window must preserve the origin of every lane and repeated constant.
  function lanePeriod(expr: number): number {
    const n = b.getExpressionInfo(expr);
    if (n.type !== b.v128) return 0;
    const literal = wideLanes ? constantPeriod(m, expr) : Number(integerSplat(m, expr, 8) !== undefined);
    if (literal) return literal;
    if (n.id === b.LoadId) {
      const load = n as b.LoadInfo;
      const src = local(load.ptr);
      if (load.isAtomic || load.bytes !== 16 || load.offset || src === undefined || (!allowInPlace && src === dst) ||
          !cursors.has(src)) return 0;
      sources.add(src);
      return 1;
    }
    if (n.id === b.UnaryId) {
      const op = n as b.UnaryInfo;
      const bytes = unaryBytes.has(op.op) ? 1 :
        wideLanes && (op.op === b.AbsVecI16x8 || op.op === b.NegVecI16x8) ? 2 :
        wideLanes && (op.op === b.AbsVecF32x4 || op.op === b.NegVecF32x4 || op.op === b.SqrtVecF32x4) ? 4 : 0;
      const input = bytes && lanePeriod(op.value);
      return input ? Math.max(bytes, input) : 0;
    }
    if (unaryOps && n.id === b.SIMDShiftId) {
      const shift = n as b.SIMDShiftInfo;
      const bytes = shiftPeriods.get(shift.op);
      const input = bytes && (wideLanes || bytes === 1) &&
        b.getExpressionId(shift.shift) === b.ConstId && lanePeriod(shift.vec);
      needsUnary = true;
      return input ? Math.max(bytes, input) : 0;
    }
    if (n.id !== b.BinaryId) return 0;
    const op = n as b.BinaryInfo;
    const unaryWord = unaryOps && extendedWordOps.has(op.op);
    needsUnary ||= unaryWord;
    const bytes = byteOps.has(op.op) ? 1 : wideLanes && halfwordOps.has(op.op) ? 2 :
      wideLanes && (wordOps.has(op.op) || unaryWord) ? 4 : 0;
    const left = bytes && lanePeriod(op.left);
    const right = left && lanePeriod(op.right);
    return right ? Math.max(bytes, left, right) : 0;
  }
  const period = lanePeriod(store.value);
  if (!period || !sources.size || sources.size > (needsUnary ? 1 : maxSources)) return 0;
  const scheduled = scheduleInterior?.();
  if (scheduleInterior && !scheduled) return 0;
  const first = sources.values().next().value!;
  const selected = period > 1 && sources.size === 1 && unarySide ? unarySide :
    side === "either" && sources.size > 1 ? "shared" : side;
  const anchor = selected === "load" ? first : dst;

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
  const phaseOf = (index: number) => m.i32.and(get(index), c(15));
  const phaseSlot = selected === "either" ? slot(b.i32) : undefined;
  const phase = () => phaseSlot === undefined ? phaseOf(anchor) : get(phaseSlot);
  const laneAligned = (index: number) => m.i32.eqz(m.i32.and(get(index), c(period - 1)));
  const nonzero = (value: number) => m.i32.ne(value, c(0));
  const phaseTest = () => nonzero(phaseSlot === undefined ? phase() :
    m.local.tee(phaseSlot, m.select(m.i32.and(nonzero(phaseOf(dst)), laneAligned(dst)),
      phaseOf(dst), phaseOf(first)), b.i32));
  let safe = m.i32.and(fits(dst), m.i64.lt_u(length(), m.i64.const(0x100000000n)));
  if (period > 1) safe = m.i32.and(safe, phaseSlot === undefined ? laneAligned(anchor) :
    m.i32.eqz(m.i32.and(phase(), c(period - 1))));
  const exact = (src: number) => m.i32.eq(get(src), get(dst));
  const hasAliasedInput = () => [...sources].map(exact).reduce((a, b) => m.i32.or(a, b));
  for (const src of sources) {
    const apart = m.i32.or(m.i64.le_u(end(dst), address(src)), m.i64.le_u(end(src), address(dst)));
    const allowed = allowInPlace ? m.i32.or(exact(src), apart) : apart;
    const compatible = (selected === "shared" || selected === "load") && src !== anchor
      ? m.i32.and(m.i32.eq(phaseOf(src), phase()), allowed) : allowed;
    safe = m.i32.and(safe, m.i32.and(fits(src), compatible));
  }
  const enough = m.i32.and(m.i32.ge_u(get(count), c(minBlocks)), phaseTest());
  const guard = m.if(aliasMode === "require" ? m.i32.and(enough, hasAliasedInput()) : enough, m.block(null, [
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
  const head = m.copyExpression(body[0]);
  const tail = new ByteOffset(m, cursors, last).copy(body[0]);
  const start: number[] = [
    m.local.set(position, m.i32.sub(c(16), phase())),
    m.local.set(last, m.i32.sub(m.i32.wrap(length()), c(16))),
  ];
  const finish: number[] = [];
  if (allowInPlace) {
    const result = slot(b.v128);
    const lo = slot(b.i64), hi = slot(b.i64), byte = slot(b.i32);
    const clip = (expression: number, prefix: boolean) => {
      const { ptr, value } = b.getExpressionInfo(expression) as b.StoreInfo;
      const loop = entry + (prefix ? "-prefix" : "-suffix");
      const index = () => get(byte);
      const word = m.select(m.i32.lt_u(index(), c(8)), m.local.get(lo, b.i64), m.local.get(hi, b.i64));
      const shift = m.i64.shl(m.i64.extend_u(m.i32.and(index(), c(7))), m.i64.const(3));
      return [
        m.local.set(result, value),
        m.local.set(lo, m.i64x2.extract_lane(m.local.get(result, b.v128), 0)),
        m.local.set(hi, m.i64x2.extract_lane(m.local.get(result, b.v128), 1)),
        m.local.set(byte, prefix ? c(0) : get(position)),
        m.loop(loop, m.block(null, [
          m.i32.store8(0, 1, m.i32.add(ptr, index()), m.i32.wrap(m.i64.shr_u(word, shift))),
          m.local.set(byte, m.i32.add(index(), c(1))),
          m.br(loop, m.i32.lt_u(index(), prefix ? get(position) : c(16))),
        ])),
      ];
    };
    // Exact aliases need each output byte to be written once. Finish both
    // short edges before the interior and leave no edge vectors live in it.
    const edges = [...clip(m.copyExpression(head), true), ...clip(m.copyExpression(tail), false)];
    if (aliasMode === "require") {
      start.push(...edges);
    } else {
      const aliases = slot(b.i32);
      start.push(m.local.set(aliases, hasAliasedInput()), m.if(get(aliases), m.block(null, edges), head));
      finish.push(m.if(m.i32.eqz(get(aliases)), tail));
    }
  } else {
    start.unshift(head);
    finish.push(tail);
  }
  const interior = scheduled ? (() => {
    const cleanup = entry + "-pipeline-tail";
    const remaining = () => get(count);
    const byteLength = () => m.i32.wrap(length());
    // Peel the original head and foot. The shifted interior contains
    // exactly one fewer vector than the original span, at the same lane phase.
    return [
      ...[...cursors].map(i => m.local.set(i, m.i32.add(get(i), get(position)))),
      m.local.set(count, m.i32.sub(remaining(), c(1))),
      scheduled,
      m.if(remaining(), m.loop(cleanup, m.block(null, [
        ...body.map(operation => m.copyExpression(operation)),
        m.br(cleanup, m.local.tee(count, m.i32.sub(remaining(), c(1)), b.i32)),
      ]))),
      // Restore the original cursors before using the saved unshifted tail.
      ...[...cursors].map(i => m.local.set(i,
        m.i32.sub(get(i), m.i32.add(m.i32.sub(byteLength(), c(16)), get(position))))),
    ];
  })() : [run(group, width), ...(width === 1 ? [] : [run(entry + "-tail", 1)])];
  let work = m.block(null, [...start, ...interior, ...finish]);
  if (outline) {
    const original = b.getFunctionInfo(func);
    const name = original.name + "." + entry;
    if (!m.getFunction(name)) {
      const captures = [...cursors].map(index => ({ index, type: b.i32 }));
      captures.push({ index: count, type: b.i32 }, { index: bytes, type: b.i64 });
      if (phaseSlot !== undefined) captures.push({ index: phaseSlot, type: b.i32 });
      const slots = captures.length;
      // Local writes in the helper are private. The caller advances the
      // original cursors and sets the loop's live counters after the call.
      m.addFunction(name, b.createType(captures.map(({ type }) => type)), b.none,
        [...b.expandType(original.params), ...original.vars], m.block(null, [
          ...captures.map(({ index, type }, i) => m.local.set(index + slots, m.local.get(i, type))),
          new ShiftLocals(m, slots).copy(work),
        ]));
      const previous = b.getPassArgument("no-inline");
      b.setPassArgument("no-inline", name);
      try { m.runPasses(["no-inline"]); }
      finally { b.setPassArgument("no-inline", previous); }
      work = m.call(name, captures.map(({ index, type }) => m.local.get(index, type)), b.none);
    }
  }
  const fast = m.block(null, [
    work,
    ...[...cursors].map(index => m.local.set(index, m.i32.add(get(index), m.i32.wrap(length())))),
    m.local.set(saved, c(0)), m.local.set(count, c(-1)),
  ]);
  return m.if(guard, fast, fallback());
}
