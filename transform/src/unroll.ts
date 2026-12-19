import { deferHorizontalSum, sumPackedByteLanes, type PackedByteSum } from "./horizontal-sum.js";
import { deferHorizontalExtrema } from "./horizontal-extrema.js";
import { widenWordPermutation } from "./word-permutation.js";
import { affineBatchSize, batchMaskCounts, batchWideLaneCounts, wideLaneCountSchedule } from "./batched-counts.js";
import { exactMapSchedule, firDotProfile, firRollingWidth, i64ProductProfile, nativeCopyWidth, neutralScannerBatchProfile, portableProfile, sampledEqualityEnabled, simdTarget, wagoPluginEnabled, wideIntrinsicsEnabled } from "./target.js";
import { commonBytePredicates } from "./loop-constants.js";
import { decrementingCounter } from "./byte-loop.js";
import b from "assemblyscript/binaryen";
import { preserveFunctions } from "./no-inline.js";
import { integerConstantValue } from "./swar.js";
import { nibbleTableStore } from "./nibble-tables.js";
import { mixedLaneStore } from "./mixed-lanes.js";
import { bulkEqualInputLoop, bulkRemainingBytes, bulkVectorMemory } from "./bulk-memory.js";
import { repeatCopyMode } from "./pattern-fill.js";
import { bulkReverseVectorMemory } from "./reverse-bulk.js";
import { ExpressionRewriter } from "./visitor.js";
import { copyNeutralRuns, groupVectorStores, resumeFixedPoint, uniformOutputPrefix } from "./grouped-stores.js";
import { uniformMaskRuns } from "./uniform-mask-stream.js";
import { nativeBinaryWindowSchedule, nativeBoxSumSchedule, nativeRuntimeMorphology, nativeWindowSchedule,
  reuseNativeWindows } from "./native-windows.js";
import { alignLaneMap } from "./aligned-lane-maps.js";
import { scheduleStrictFloatDot } from "./strict-float-dot.js";
import { floatSignSchedule, scheduleFloatSigns } from "./float-sign-stream.js";
import { scheduleNativeFloatScale } from "./native-float-scale.js";
import { specializeRuntimeReciprocal } from "./runtime-reciprocal.js";
import { batchDeltaCount, type DeltaCountSchedule } from "./delta-count.js";
import { batchPopulationStream, populationSchedule, populationStoreSchedule } from "./population-stream.js";
import { batchNativeRecordCount, sparseRecordSchedule, type RecordCountSchedule } from "./native-record-count.js";
import { scheduleWideningStream } from "./widen-stream.js";
import { signedQuarterHalfUp, type BoxAverageInputs } from "./packed-arithmetic.js";
import { reuseBoxRows } from "./box-windows.js";
import { wagoSpan } from "./wago-span.js";
import { rollStencilMask, type StencilRoll } from "./stencil-mask.js";
import { rollFirLoads } from "./fir-stream.js";
import { dotFirLoads } from "./fir-dot.js";

// Copy only bounded, straight-line vector bodies. In particular neither loop
// control local may be observable inside the body.
function canCopy(
  expr: number,
  count: number,
  saved: number,
  budget: {
    nodes: number;
    packed: boolean;
    vectorOps: number;
    loads: number;
    indexed: boolean;
    windowed: boolean;
    stores: number;
    saturatingDifference: boolean;
    writes: Map<number, number>;
  },
): boolean {
  if (--budget.nodes < 0) return false;
  const n = b.getExpressionInfo(expr);
  if (n.type === b.v128) {
    budget.packed = true;
    if (n.id === b.BinaryId || n.id === b.SIMDShuffleId || n.id === b.SIMDShiftId ||
        n.id === b.SIMDReplaceId || n.id === b.SIMDTernaryId ||
        (n.id === b.UnaryId && b.getExpressionId((n as b.UnaryInfo).value) !== b.ConstId))
      budget.vectorOps++;
  }
  const child = (x: number) => canCopy(x, count, saved, budget);
  switch (n.id) {
    case b.BlockId:
      // Byte-set synthesis may wrap saved inputs and their mask in a block.
      return (
        (simdTarget() === "x64" ||
          process.env["AS_SIMD_PREDICATE_LOOPS"] === "1" ||
          commonBytePredicates()) &&
        n.type !== b.none &&
        (n as b.BlockInfo).children.every(child)
      );
    case b.DropId:
      return (
        (simdTarget() === "x64" ||
          process.env["AS_SIMD_PREDICATE_LOOPS"] === "1" ||
          commonBytePredicates()) &&
        child((n as b.DropInfo).value)
      );
    case b.GlobalGetId:
      return budget.windowed;
    case b.ConstId: {
      if (n.type === b.i64) {
        // Recognize repeated byte masks used in packed integer arithmetic.
        const value = integerConstantValue(expr, 64)!;
        const byte = value & 255n;
        if (
          byte !== 0n &&
          byte !== 255n &&
          value === byte * 0x0101010101010101n
        )
          budget.packed = true;
      }
      return true;
    }
    case b.LocalGetId:
    case b.LocalSetId: {
      const local = n as b.LocalSetInfo;
      if (n.id === b.LocalSetId)
        budget.writes.set(
          local.index,
          (budget.writes.get(local.index) ?? 0) + 1,
        );
      return (
        local.index !== count &&
        local.index !== saved &&
        (n.id === b.LocalGetId || child(local.value))
      );
    }
    case b.UnaryId:
      return child((n as b.UnaryInfo).value);
    case b.BinaryId:
    case b.SIMDShuffleId: {
      const pair = n as b.BinaryInfo;
      if (n.id === b.BinaryId && pair.op === b.AddSatSVecI16x8) {
        const hasDifference = (expr: number) => {
          const saved = node<b.LocalSetInfo>(expr, b.LocalSetId);
          return node<b.BinaryInfo>(saved?.value ?? expr, b.BinaryId)?.op === b.SubSatSVecI16x8;
        };
        budget.saturatingDifference ||= hasDifference(pair.left) || hasDifference(pair.right);
      }
      return child(pair.left) && child(pair.right);
    }
    case b.SIMDExtractId: {
      const node = n as b.SIMDExtractInfo;
      return child(node.vec);
    }
    case b.SIMDReplaceId: {
      const node = n as b.SIMDReplaceInfo;
      return child(node.vec) && child(node.value);
    }
    case b.SIMDShiftId: {
      const node = n as b.SIMDShiftInfo;
      return child(node.vec) && child(node.shift);
    }
    case b.SIMDTernaryId: {
      const node = n as b.SIMDTernaryInfo;
      return child(node.a) && child(node.b) && child(node.c);
    }
    case b.SIMDLoadId: {
      const node = n as b.SIMDLoadInfo;
      budget.loads++;
      return child(node.ptr);
    }
    case b.SIMDLoadStoreLaneId: {
      const node = n as b.SIMDLoadStoreLaneInfo;
      if (node.type === b.none) budget.stores++;
      else budget.loads++;
      return child(node.ptr) && child(node.vec);
    }
    case b.LoadId:
      budget.indexed ||= indexedAddress((n as b.LoadInfo).ptr);
      if (n.type === b.v128) budget.loads++;
      return child((n as b.LoadInfo).ptr);
    case b.StoreId: {
      const store = n as b.StoreInfo;
      budget.indexed ||= indexedAddress(store.ptr);
      if (store.bytes === 16) budget.stores++;
      return child(store.ptr) && child(store.value);
    }
    default:
      return false;
  }
}

function node<T extends b.ExpressionInfo>(
  expr: number,
  id: number,
): T | undefined {
  return expr && b.getExpressionId(expr) === id
    ? (b.getExpressionInfo(expr) as T)
    : undefined;
}

function indexedAddress(ptr: number): boolean {
  const add = node<b.BinaryInfo>(ptr, b.BinaryId);
  return (
    add?.op === b.AddInt32 &&
    b.getExpressionId(add.left) === b.LocalGetId &&
    b.getExpressionId(add.right) === b.LocalGetId
  );
}

/** Strength-reduce base + induction to a separate cursor per memory stream.
 * Both expressions use wrapping i32 arithmetic. Each load/store keeps its
 * original static offset and position, including when buffers overlap. */
class StreamCursors extends ExpressionRewriter {
  readonly initializers: number[] = [];
  readonly steps = new Map<number, number>();
  private readonly locals = new Map<string, number>();

  constructor(
    module: b.Module,
    private readonly func: number,
    private readonly strides: Map<number, number>,
    private readonly writes: Map<number, number>,
  ) {
    super(module);
  }

  copy(expr: number): number {
    return this.visit(this.module.copyExpression(expr));
  }

  protected rewrite(expr: number): number {
    const access = b.getExpressionInfo(expr);
    if (access.id !== b.LoadId && access.id !== b.StoreId) return expr;
    const address = node<b.BinaryInfo>(
      (access as b.LoadInfo | b.StoreInfo).ptr,
      b.BinaryId,
    );
    if (address?.op !== b.AddInt32) return expr;
    const left = node<b.LocalGetInfo>(address.left, b.LocalGetId);
    const right = node<b.LocalGetInfo>(address.right, b.LocalGetId);
    if (!left || !right) return expr;
    const [index, base] = this.strides.has(left.index)
      ? [left.index, right.index]
      : [right.index, left.index];
    const step = this.strides.get(index);
    if (!step || this.writes.has(base)) return expr;
    const key = base + ":" + index;
    let local = this.locals.get(key);
    if (local === undefined) {
      const raw = b as unknown as {
        _BinaryenFunctionAddVar(func: number, type: number): number;
      };
      local = raw._BinaryenFunctionAddVar(this.func, b.i32);
      this.locals.set(key, local);
      this.steps.set(local, step);
      this.initializers.push(
        this.module.local.set(
          local,
          this.module.i32.add(
            this.module.local.get(base, b.i32),
            this.module.local.get(index, b.i32),
          ),
        ),
      );
    }
    const raw = b as unknown as {
      _BinaryenLoadSetPtr(e: number, p: number): void;
      _BinaryenStoreSetPtr(e: number, p: number): void;
    };
    const ptr = this.module.local.get(local, b.i32);
    if (access.id === b.LoadId) raw._BinaryenLoadSetPtr(expr, ptr);
    else raw._BinaryenStoreSetPtr(expr, ptr);
    return expr;
  }
}

// Keep a constant modular difference between each input and the output.
class RelativePointers extends ExpressionRewriter {
  constructor(
    module: b.Module,
    private readonly anchor: number,
    private readonly deltas: Map<number, number>,
  ) {
    super(module);
  }

  copy(expr: number): number {
    return this.visit(this.module.copyExpression(expr));
  }

  protected rewrite(expr: number): number {
    const get = node<b.LocalGetInfo>(expr, b.LocalGetId);
    if (!get) return expr;
    const delta = this.deltas.get(get.index);
    if (delta === undefined) return expr;
    return this.module.i32.add(
      this.module.local.get(this.anchor, b.i32),
      this.module.local.get(delta, b.i32),
    );
  }
}

class InductionOffsets extends ExpressionRewriter {
  constructor(
    module: b.Module,
    private readonly strides: Map<number, number>,
    private readonly iteration: number,
    private readonly banks?: ReadonlyMap<number, readonly number[]>,
  ) {
    super(module);
  }

  copy(expr: number): number {
    return this.visit(this.module.copyExpression(expr));
  }

  protected rewrite(expr: number): number {
    const block = node<b.BlockInfo>(expr, b.BlockId);
    // canCopy accepted only branch-free value blocks. Their labels need
    // not survive cloning and Binaryen requires labels to be unique.
    if (block?.name) return this.module.block(null, block.children, block.type);
    const local = node<b.LocalGetInfo>(expr, b.LocalGetId);
    if (this.banks?.size) {
      const set = node<b.LocalSetInfo>(expr, b.LocalSetId);
      const index = local?.index ?? set?.index;
      const bank = index === undefined ? undefined : this.banks.get(index);
      if (bank) {
        const slot = bank[this.iteration % bank.length];
        if (local) return this.module.local.get(slot, local.type);
        if (set && !set.isTee) return this.module.local.set(slot, set.value);
      }
    }
    const stride = this.iteration && local && this.strides.get(local.index);
    return stride
      ? this.module.i32.add(
          expr,
          this.module.i32.const(stride * this.iteration),
        )
      : expr;
  }
}

/** Keep the three memory addresses in lockstep, including modulo-i32 wrap.
 * The four-vector form leaves the original loop to process its tail. */
function pointerTerminatedLoop(
  m: b.Module, func: number, expr: number, store: number, strides: Map<number, number>,
  { dst, counterIndex, savedIndex, groupedCursor, minimumBlocks }: {
    dst: number; counterIndex: number; savedIndex: number; groupedCursor: boolean;
    minimumBlocks?: number;
  },
): number {
  const loop = b.getExpressionInfo(expr) as b.LoopInfo;
  const getCount = () => m.local.get(counterIndex, b.i32);
  const api = b as unknown as { _BinaryenFunctionAddVar(f: number, t: number): number };
  const local = () => api._BinaryenFunctionAddVar(func, b.i32);
  const ptr = (i: number) => m.local.get(i, b.i32);
  const deltas = new Map<number, number>();
  const init: number[] = [], restore: number[] = [];
  for (const index of strides.keys()) {
    if (index === dst) continue;
    const delta = local();
    deltas.set(index, delta);
    init.push(m.local.set(delta, m.i32.sub(ptr(index), ptr(dst))));
    restore.push(m.local.set(index, m.i32.add(ptr(dst), ptr(delta))));
  }
  const n = local(), stop = local();
  const label = loop.name + "-as-simd-bulk";
  const chunk = loop.name + "-as-simd-chunk";
  const relative = new RelativePointers(m, dst, deltas);
  // Limit each chunk to less than one full address-space traversal.
  const max = () => m.i32.const(0x0fffffff);
  const iterations = groupedCursor ? 4 : 1;
  const template = relative.copy(store);
  const operations = [template];
  const cursorStride = new Map([[dst, 16]]);
  for (let i = 1; i < iterations; ++i)
    operations.push(new InductionOffsets(m, cursorStride, i).copy(template));
  const hasChunk = () => groupedCursor ? m.i32.ge_u(getCount(), m.i32.const(4)) : getCount();
  const enter = minimumBlocks === undefined ? hasChunk() : m.i32.ge_u(getCount(), m.i32.const(minimumBlocks));
  const bounded = m.select(m.i32.lt_u(getCount(), max()), getCount(), max());
  return m.block(null, [
    m.if(enter, m.block(null, [...init, m.loop(chunk, m.block(null, [
      m.local.set(n, groupedCursor ? m.i32.and(bounded, m.i32.const(-4)) : bounded),
      m.local.set(stop, m.i32.add(ptr(dst), m.i32.shl(ptr(n), m.i32.const(4)))),
      m.loop(label, m.block(null, [
        ...operations,
        m.local.set(dst, m.i32.add(ptr(dst), m.i32.const(16 * iterations))),
        m.br(label, m.i32.ne(ptr(dst), ptr(stop))),
      ])),
      m.local.set(counterIndex, m.i32.sub(getCount(), ptr(n))),
      m.br(chunk, hasChunk()),
    ])), ...restore])),
    ...(groupedCursor ? [expr] : [m.local.set(savedIndex, m.i32.const(0)),
      m.local.set(counterIndex, m.i32.const(-1))]),
  ]);
}

type MaskedRecordSchedule = "factor" | "unfactored";

/** Count several complete record comparisons under one backedge. */
function batchRecordEquality(m: b.Module, loop: number, label: string, body: number[],
  counter: number, saved: number, width: number, masked?: MaskedRecordSchedule,
): number {
  if (body.length !== 3 && !(masked && body.length === 2)) return 0;
  const update = node<b.LocalSetInfo>(body[0], b.LocalSetId);
  const sum = update && node<b.BinaryInfo>(update.value, b.BinaryId);
  if (!update || update.isTee || sum?.op !== b.AddInt32) return 0;
  const index = (expr: number) => node<b.LocalGetInfo>(expr, b.LocalGetId)?.index;
  const countExpr = index(sum.left) === update.index ? sum.right :
    index(sum.right) === update.index ? sum.left : 0;
  const zero = node<b.UnaryInfo>(countExpr, b.UnaryId);
  const combined = zero && node<b.BinaryInfo>(zero.value, b.BinaryId);
  const maskedWords = combined?.op === b.AndInt64 && body.length === 3;
  const rightMask = maskedWords ? integerConstantValue(combined.right, 64) : null;
  const leftMask = maskedWords && rightMask === null ? integerConstantValue(combined.left, 64) : null;
  const bits = rightMask ?? leftMask;
  const or = bits === null ? combined :
    node<b.BinaryInfo>(rightMask === null ? combined!.right : combined!.left, b.BinaryId);
  if (zero?.op !== b.EqZInt64 || or?.op !== b.OrInt64) return 0;
  const cursors: number[] = [];
  const advanceBases: number[] = [];
  for (const expr of body.slice(1)) {
    const advance = node<b.LocalSetInfo>(expr, b.LocalSetId);
    const add = advance && node<b.BinaryInfo>(advance.value, b.BinaryId);
    const base = add && index(add.left);
    if (!advance || advance.isTee || add?.op !== b.AddInt32 || base === undefined ||
        node<b.ConstInfo>(add.right, b.ConstId)?.value !== 16) return 0;
    cursors.push(advance.index);
    advanceBases.push(base);
  }
  if (new Set([...cursors, update.index, saved, counter]).size !== cursors.length + 3) return 0;
  const aliases = new Map<number, number>();
  const address = (expr: number) => {
    const get = index(expr);
    if (get !== undefined) return aliases.get(get) ?? get;
    const tee = node<b.LocalSetInfo>(expr, b.LocalSetId);
    const source = tee?.isTee ? index(tee.value) : undefined;
    if (!tee || source === undefined || !cursors.includes(source) ||
        aliases.has(tee.index) || [counter, saved, update.index, ...cursors].includes(tee.index)) return;
    aliases.set(tee.index, source);
    return source;
  };
  const words: { a: b.LoadInfo; b: b.LoadInfo; left: number; right: number }[] = [];
  const literals: { load: b.LoadInfo; mask: bigint; value: bigint }[] = [];
  for (const expr of [or.left, or.right]) {
    const xor = node<b.BinaryInfo>(expr, b.BinaryId);
    if (xor?.op !== b.XorInt64) return 0;
    if (cursors.length === 1) {
      const literal = (a: number, c: number) => {
        const value = integerConstantValue(c, 64);
        return value === null ? undefined : { input: a, value };
      };
      const tagged = literal(xor.left, xor.right) ?? literal(xor.right, xor.left);
      if (!tagged) return 0;
      const and = node<b.BinaryInfo>(tagged.input, b.BinaryId);
      const field = and?.op === b.AndInt64 && (literal(and.left, and.right) ?? literal(and.right, and.left));
      const load = node<b.LoadInfo>(field ? field.input : tagged.input, b.LoadId);
      if (!load || load.type !== b.i64 || load.bytes !== 8 || load.isAtomic || address(load.ptr) !== cursors[0]) return 0;
      literals.push({ load, mask: field ? field.value : -1n, value: tagged.value });
      continue;
    }
    const a = node<b.LoadInfo>(xor.left, b.LoadId), bWord = node<b.LoadInfo>(xor.right, b.LoadId);
    if (!a || !bWord || a.type !== b.i64 || bWord.type !== b.i64 || a.bytes !== 8 || bWord.bytes !== 8 ||
        a.isAtomic || bWord.isAtomic || a.offset !== bWord.offset) return 0;
    const left = address(a.ptr), right = address(bWord.ptr);
    if (left === undefined || right === undefined || left === right ||
        !cursors.includes(left) || !cursors.includes(right)) return 0;
    words.push({ a, b: bWord, left, right });
  }
  // AssemblyScript can advance from the tee'd load address rather than
  // the original cursor. The reads above prove what each tee contains.
  if (advanceBases.some((base, i) => (aliases.get(base) ?? base) !== cursors[i])) return 0;
  const halfOffsets = literals.length ? literals.map(({ load }) => load.offset) : words.map(({ a }) => a.offset);
  if (halfOffsets[0] === halfOffsets[1] || !halfOffsets.every(offset => offset === 0 || offset === 8)) return 0;

  const get = (i: number) => m.local.get(i, b.i32);
  const bytes = () => m.i64.shl(m.i64.extend_u(get(counter)), m.i64.const(4));
  const withinMemory = (i: number) => m.i64.le_u(m.i64.add(m.i64.extend_u(get(i)), bytes()),
    m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16)));
  const reduce = (items: number[]): number => {
    if (items.length === 1) return items[0];
    const half = items.length / 2;
    return m.i32.add(reduce(items.slice(0, half)), reduce(items.slice(half)));
  };
  const tests = Array.from({ length: width }, (_, i) => {
    if (literals.length) {
      const read = (load: b.LoadInfo) => m.i64.load(load.offset + 16 * i, load.align, get(cursors[0]));
      const common = literals[0].mask;
      const factor = masked === "factor" && literals.every(({ mask, value }) => mask === common && (value & ~mask) === 0n);
      const [lo, hi] = literals.map(({ load, mask, value }) => m.i64.xor(
        factor || mask === -1n ? read(load) : m.i64.and(read(load), m.i64.const(BigInt.asIntN(64, mask))),
        m.i64.const(BigInt.asIntN(64, value)),
      ));
      const merged = m.i64.or(lo, hi);
      return m.i64.eqz(factor && common !== -1n ? m.i64.and(merged, m.i64.const(BigInt.asIntN(64, common))) : merged);
    }
    const [lo, hi] = words.map(({ a, b, left, right }) => m.i64.xor(
      m.i64.load(a.offset + 16 * i, a.align, get(left)),
      m.i64.load(b.offset + 16 * i, b.align, get(right)),
    ));
    const difference = m.i64.or(lo, hi);
    return m.i64.eqz(bits === null ? difference : m.i64.and(difference, m.i64.const(BigInt.asIntN(64, bits))));
  });
  const enough = () => m.i32.ge_u(get(counter), m.i32.const(width));
  // Keep the original access order for potentially trapping or wrapping spans.
  // A tee'd pointer can remain live after the original loop exits.
  const restore = [...aliases].map(([alias, cursor]) => m.local.set(alias, m.i32.sub(get(cursor), m.i32.const(16))));
  const grouped = m.loop(label, m.block(null, [
    m.local.set(update.index, m.i32.add(get(update.index), reduce(tests))),
    ...cursors.map(i => m.local.set(i, m.i32.add(get(i), m.i32.const(width * 16)))),
    m.local.set(counter, m.i32.sub(get(counter), m.i32.const(width))),
    m.br(label, enough()),
  ]));
  const fullSpan = literals.length ? withinMemory(cursors[0]) : m.i32.and(withinMemory(cursors[0]), withinMemory(cursors[1]));
  const enter = m.if(enough(), fullSpan, m.i32.const(0));
  return m.block(null, [m.if(enter, m.block(null, [grouped, ...restore])), loop]);
}

export class RecordEqualityBatches extends ExpressionRewriter {
  rewrites = 0;
  constructor(module: b.Module, private readonly width: number, private readonly masked?: MaskedRecordSchedule) {
    super(module);
  }

  protected rewrite(expr: number): number {
    const loop = node<b.LoopInfo>(expr, b.LoopId);
    if (!loop || loop.type !== b.none) return expr;
    const header = node<b.BlockInfo>(loop.body, b.BlockId);
    const guard = header && node<b.IfInfo>(header.children[1], b.IfId);
    const control = header && guard && decrementingCounter(header, guard);
    const block = guard && node<b.BlockInfo>(guard.ifTrue, b.BlockId);
    const jump = block && node<b.BreakInfo>(block.children.at(-1) ?? 0, b.BreakId);
    if (!control || !block || jump?.name !== loop.name || jump.condition || jump.value) return expr;
    const batch = batchRecordEquality(this.module, expr, loop.name + "-as-simd-record-batch", block.children.slice(0, -1),
      control.counter, control.saved, this.width, this.masked);
    if (batch) this.rewrites++;
    return batch || expr;
  }
}

export class VectorLoopUnroller {
  private readonly reverseBulk: boolean;
  private readonly forwardPatterns: boolean;
  private readonly repeatCopy: boolean;
  private readonly copyWidth?: 4 | 8;
  private readonly reversePatterns: boolean;
  private readonly equalInputs: boolean;
  private readonly equalBitwiseInputs: boolean | "tree";
  private readonly equalInputSchedule?: string;
  private readonly tunedTerminalAlias: boolean;
  private readonly equalInputHelpers = new Map<"copy" | "fill", string>();
  private readonly outlineTail: boolean;
  private readonly recordCount?: RecordCountSchedule;
  private readonly sparseRecords: ReturnType<typeof sparseRecordSchedule>;
  private readonly mixedRecordRange?: { minimum: number; maximum?: number };
  private readonly shuffleSampledRecords: boolean;
  private readonly deltaCount?: DeltaCountSchedule;
  private readonly population: ReturnType<typeof populationSchedule>;
  private readonly populationStores: ReturnType<typeof populationStoreSchedule>;
  private readonly floatSigns: ReturnType<typeof floatSignSchedule>;
  private readonly wideLaneCounts: ReturnType<typeof wideLaneCountSchedule>;
  private readonly resultPipeline = /^(loads)?(4|8)$/.exec(process.env["AS_SIMD_BINARY_RESULT_PIPELINE"] ?? "");
  private readonly resultPipelineFallbacks = new Set<number>();
  private readonly orderedMapFallbacks = new Set<number>();
  private readonly forwardOverlapFallbacks = new Set<number>();

  constructor(private readonly module: b.Module, private readonly speedBuild = false,
    private readonly boxWindow?: { inputs: ReadonlyMap<number, BoxAverageInputs>; width: number; minimum: number }) {
    const engine = process.env["AS_SIMD_ENGINE"];
    const target = simdTarget();
    this.population = populationSchedule(speedBuild);
    this.populationStores = populationStoreSchedule(speedBuild);
    this.floatSigns = floatSignSchedule(speedBuild);
    this.wideLaneCounts = wideLaneCountSchedule(speedBuild);
    const arm64 = target === "arm64";
    this.sparseRecords = sparseRecordSchedule(speedBuild);
    const recordCountSetting = process.env["AS_SIMD_NATIVE_RECORD_COUNT"];
    const sampledRecords = recordCountSetting === undefined && sampledEqualityEnabled(speedBuild, true);
    const recordCount = recordCountSetting ?? (sampledRecords && arm64 && engine === "wago" ? "field-adaptive" :
      speedBuild && arm64 ? "narrow4" : "");
    this.shuffleSampledRecords = sampledRecords &&
      (arm64 && (engine === "v8" || engine === "jsc") || target === "x64" && engine === "wago");
    if (recordCount === "field-adaptive") {
      this.recordCount = "narrow4";
      this.mixedRecordRange = { minimum: 4096, maximum: engine === "wago" ? undefined : 8192 };
    }
    if (recordCount === "pairs4" || recordCount === "pairs8" || recordCount === "narrow4" ||
        recordCount === "narrow8" || recordCount === "words8" || recordCount === "mixed8" ||
        recordCount === "trim8" || recordCount === "trim32" || recordCount === "packed-mixed8" ||
        recordCount === "shuffle4") this.recordCount = recordCount;
    const armDeltaCount = engine === "v8" ? "extract" : engine === "jsc" ? "narrow" : "staged";
    const x64DeltaCount = engine === "v8" ? "narrow-gp8" : engine === "jsc" ? "narrow8" : engine === "wago" ? "narrow" : "";
    const deltaCount = process.env["AS_SIMD_DELTA_COUNT"] ?? (speedBuild
      ? arm64 ? armDeltaCount : target === "x64" ? x64DeltaCount : "" : "");
    if (deltaCount === "ordered" || deltaCount === "staged" || deltaCount === "staged8" ||
        deltaCount === "mixed" || deltaCount === "mixed8" || deltaCount === "extract" ||
        deltaCount === "narrow" || deltaCount === "narrow8" || deltaCount === "narrow-gp8") this.deltaCount = deltaCount;
    this.outlineTail = process.env["AS_SIMD_OUTLINE_STREAM_TAIL"] === "1" &&
      !!(module.getFeatures() & b.Features.SIMD128);
    const tunedReverse = speedBuild && arm64 &&
      (engine === "v8" || engine === "jsc" || engine === "wago");
    const tunedEqual = tunedReverse && (engine === "v8" || engine === "jsc");
    const equalSetting = process.env["AS_SIMD_BULK_EQUAL_INPUTS"];
    const aliasSchedule = process.env["AS_SIMD_NATIVE_ALIAS_SCHEDULE"];
    this.tunedTerminalAlias = tunedReverse && engine === "wago" && equalSetting === undefined &&
      aliasSchedule === undefined && process.env["AS_SIMD_BULK_MEMORY"] !== "0";
    this.equalInputSchedule = aliasSchedule ?? (this.tunedTerminalAlias ? "terminal" : undefined);
    this.equalInputs = process.env["AS_SIMD_BULK_MEMORY"] !== "0" &&
      (equalSetting ?? (tunedEqual ? "1" : "0")) === "1";
    const bitwiseAlias = process.env["AS_SIMD_BULK_EQUAL_BITWISE"] ?? (tunedReverse ? "tree" : "0");
    this.equalBitwiseInputs = speedBuild && process.env["AS_SIMD_BULK_MEMORY"] !== "0" &&
      (bitwiseAlias === "tree" ? "tree" : bitwiseAlias === "1");
    this.reverseBulk = process.env["AS_SIMD_BULK_MEMORY"] !== "0" &&
      (process.env["AS_SIMD_REVERSE_BULK"] ?? (tunedReverse ? "1" : "0")) === "1";
    const patterns = process.env["AS_SIMD_BULK_MEMORY"] === "0" ? "0" :
      process.env["AS_SIMD_PATTERN_FILL"] ?? (tunedReverse ? "reverse" : "0");
    this.forwardPatterns = patterns === "1";
    this.reversePatterns = this.forwardPatterns || patterns === "reverse";
    this.repeatCopy = speedBuild && repeatCopyMode() !== undefined;
    this.copyWidth = nativeCopyWidth(speedBuild && !!(module.getFeatures() & b.Features.SIMD128));
  }

  rewrite(expr: number, func: number): number {
    const isolateAliasFallback = this.equalInputSchedule === "isolate";
    const returnAfterAlias = this.equalInputSchedule === "terminal" || isolateAliasFallback;
    const configuredMasks = process.env["AS_SIMD_MASK_RUNS"];
    const splitMasks = configuredMasks === "split" || configuredMasks === "fill-split" || configuredMasks === "equal-residual";
    const terminalMasks = splitMasks || configuredMasks === "fill-dispatch";
    const original = this.outlineTail || returnAfterAlias || terminalMasks ? b.getFunctionInfo(func) : undefined;
    const entryLoop = original?.results === b.none &&
      (original.body === expr || this.singleLoopBody(original.body, expr));
    const terminalLoop = original?.results === b.none &&
      (isolateAliasFallback
        ? entryLoop
        : this.endsWithLoop(original.body, expr));
    const useHelper = this.equalInputSchedule === "outline" || this.equalInputSchedule === "layout" || returnAfterAlias;
    const binaryAlias = this.tunedTerminalAlias && terminalLoop ? "terminal" : this.equalInputs;
    const alias = binaryAlias || this.equalBitwiseInputs
      ? bulkEqualInputLoop(this.module, expr, binaryAlias, this.equalBitwiseInputs,
        useHelper ? { names: this.equalInputHelpers, preserveCalls: this.equalInputSchedule === "outline" } : undefined,
        this.repeatCopy ? func : undefined)
      : undefined;
    const dense = this.rewriteLoop(expr, func);
    const tile = /^(forward|reverse)(4|8)$/.exec(process.env["AS_SIMD_DISJOINT_TILES"] ?? "");
    const scaleSetting = process.env["AS_SIMD_NATIVE_FLOAT_SCALE"];
    const engine = process.env["AS_SIMD_ENGINE"];
    const target = simdTarget();
    const tunedEngine = engine === "v8" || engine === "jsc" || engine === "wago";
    const tunedScale = scaleSetting === undefined && target === "x64" && tunedEngine;
    const scale = /^(probe|adaptive)(4|8)$/.exec(scaleSetting ?? (tunedScale ? "adaptive8" : ""));
    const configuredReciprocal = process.env["AS_SIMD_RUNTIME_RECIPROCAL"];
    const dynamicReciprocal = configuredReciprocal === undefined
      ? tunedEngine && (target === "arm64" || target === "x64") : configuredReciprocal === "1";
    const loop = (tile || scale || dynamicReciprocal) && this.speedBuild ? node<b.LoopInfo>(expr, b.LoopId) : undefined;
    const header = loop?.type === b.none ? node<b.BlockInfo>(loop.body, b.BlockId) : undefined;
    const guard = header && node<b.IfInfo>(header.children[1], b.IfId);
    const control = header && guard && !guard.ifFalse ? decrementingCounter(header, guard) : undefined;
    const work = guard && control && node<b.BlockInfo>(guard.ifTrue, b.BlockId);
    const jump = work && node<b.BreakInfo>(work.children.at(-1) ?? 0, b.BreakId);
    const body = loop && control && work && work.children.length > 1 &&
      jump?.name === loop.name && !jump.condition && !jump.value ? work.children.slice(0, -1) : undefined;
    const tiled = tile && loop && control && body
      ? groupVectorStores(this.module, func, body, control.counter, control.saved,
        loop.name + "-as-simd-disjoint-tiles", Number(tile[2]), tile[1] === "reverse" ? "reverse-tiles" : "disjoint-tiles",
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
        "paired-binary", undefined, 4096) : 0;
    const sampled = scale && loop && control && body
      ? scheduleNativeFloatScale(this.module, func, body, control.counter, control.saved,
        loop.name + "-as-simd-native-float-scale", Number(scale[2]), tunedScale ? 3 : 0,
        scale[1] === "probe" ? "probe" : "adaptive") : 0;
    const fallback = tiled || sampled
      ? this.module.block(null, [...(tiled ? [tiled] : []), ...(sampled ? [sampled] : []), dense]) : dense;
    let result = fallback;
    if (alias) {
      if (alias.usesHelper && returnAfterAlias && terminalLoop) {
        const dense = isolateAliasFallback ? this.isolateDenseContinuation(func, fallback, "dense") : fallback;
        result = this.module.block(null, [this.module.if(alias.condition, this.module.return()), dense]);
      } else if (alias.nested && returnAfterAlias && terminalLoop) {
        result = this.module.block(null, [
          this.module.if(alias.condition, this.module.block(null, [alias.fast, this.module.return()])),
          fallback,
        ]);
      } else if (this.equalInputSchedule === "early" || alias.usesHelper) {
        const label = (b.getExpressionInfo(expr) as b.LoopInfo).name + "-as-simd-equal-exit";
        result = this.module.block(label, [
          this.module.if(alias.condition, this.module.block(null, [alias.fast, this.module.br(label)])),
          fallback,
        ]);
      } else {
        result = this.module.if(alias.condition, alias.fast, fallback);
      }
    }
    const neutralCopy = process.env["AS_SIMD_NEUTRAL_COPY"] ??
      (target === "x64" && engine === "v8" && process.env["AS_SIMD_GROUPED_STORES"] === undefined &&
        process.env["AS_SIMD_SPARSE_UPDATES"] === undefined && process.env["AS_SIMD_UNROLL_FACTOR"] === undefined &&
        process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined ? "in-place" : undefined);
    const copyRuns = neutralCopy === "simd" || neutralCopy === "mixed" || neutralCopy === "resume" ||
      neutralCopy === "resume-mixed" || neutralCopy === "in-place";
    const uniformPrefix = process.env["AS_SIMD_UNIFORM_OUTPUT_PREFIX"] === "1";
    const fixedRuns = process.env["AS_SIMD_RESUME_FIXED_POINT"] === "1";
    const tunedMasks = target === "x64" && (engine === "v8" || engine === "jsc");
    const maskRuns = configuredMasks ?? (tunedMasks ? "tuned" : undefined);
    const uniformMasks = maskRuns === "simd" || maskRuns === "mixed" || maskRuns === "outline" ||
      maskRuns === "gate" || maskRuns === "either" || maskRuns === "absorbing" || maskRuns === "tuned" ||
      (maskRuns === "split" || maskRuns === "fill-dispatch" || maskRuns === "fill-split" || maskRuns === "equal-residual") && entryLoop;
    if (this.speedBuild && (uniformPrefix || copyRuns || fixedRuns || uniformMasks) &&
        process.env["AS_SIMD_BULK_MEMORY"] !== "0") {
      const loop = node<b.LoopInfo>(expr, b.LoopId);
      const header = loop && node<b.BlockInfo>(loop.body, b.BlockId);
      const guard = header && node<b.IfInfo>(header.children[1], b.IfId);
      const control = header && guard && decrementingCounter(header, guard);
      const work = control && node<b.BlockInfo>(guard!.ifTrue, b.BlockId);
      const jump = work && node<b.BreakInfo>(work.children.at(-1) ?? 0, b.BreakId);
      if (loop && control && work && jump?.name === loop.name && !jump.condition && !jump.value) {
        const body = work.children.slice(0, -1);
        const masked = uniformMasks
          ? uniformMaskRuns(this.module, func, body, control.counter, control.saved, loop.name + "-as-simd-mask-runs", maskRuns)
          : 0;
        const copy = !masked && copyRuns
          ? copyNeutralRuns(this.module, func, body, control.counter, control.saved, loop.name + "-as-simd-neutral-copy", neutralCopy)
          : 0;
        const fixed = !masked && fixedRuns ? resumeFixedPoint(this.module, func, body, control.counter, control.saved,
          loop.name + "-as-simd-fixed-runs") : 0;
        const prefix = masked || copy || fixed || (uniformPrefix ? uniformOutputPrefix(this.module, func, body,
          control.counter, control.saved, loop.name + "-as-simd-uniform-output") : 0);
        if (prefix) {
          if (masked && splitMasks) result = this.isolateDenseContinuation(func, result, "mask-dense");
          result = this.module.block(null, [prefix, result]);
        }
      }
    }
    if (dynamicReciprocal && loop && header && guard && control && body) {
      const budget = {
        nodes: 80, packed: false, vectorOps: 0, loads: 0, indexed: false,
        windowed: false, stores: 0, saturatingDifference: false, writes: new Map<number, number>(),
      };
      if (body.every(part => canCopy(part, control.counter, control.saved, budget)) && budget.vectorOps)
        result = specializeRuntimeReciprocal(this.module, func, loop, header, guard, body, control.counter,
          budget.writes, result, fast => this.rewriteLoop(fast, func));
    }
    if (!this.outlineTail || !original || result === expr || original.results !== b.none ||
        (original.body !== expr && !this.singleLoopBody(original.body, expr))) return result;
    return this.outlineOrderedTail(result, expr, original);
  }

  rewriteBoxSum(expr: number, func: number): number {
    const schedule = nativeBoxSumSchedule(this.speedBuild);
    const loop = schedule && node<b.LoopInfo>(expr, b.LoopId);
    const header = loop?.type === b.none ? node<b.BlockInfo>(loop.body, b.BlockId) : undefined;
    const guard = header && node<b.IfInfo>(header.children[1], b.IfId);
    if (!guard) return expr;
    const control = header && decrementingCounter(header, guard);
    const body = control && node<b.BlockInfo>(guard.ifTrue, b.BlockId)?.children;
    if (!schedule || !loop || !control || !body?.length) return expr;
    const backedge = node<b.BreakInfo>(body[body.length - 1], b.BreakId);
    if (!backedge || backedge.name !== loop.name || backedge.condition || backedge.value) return expr;
    const fast = reuseNativeWindows(this.module, func, body.slice(0, -1), control.counter, control.saved, loop.name, schedule);
    return fast ? this.module.block(null, [fast, expr]) : expr;
  }

  private isolateDenseContinuation(func: number, fallback: number, suffix: "dense" | "mask-dense"): number {
    const m = this.module;
    const functionInfo = b.getFunctionInfo(func);
    // Only the original parameters are live at the continuation.
    const name = functionInfo.name + ".as-simd-" + suffix;
    if (m.getFunction(name)) return fallback;
    m.addFunction(name, functionInfo.params, b.none, functionInfo.vars, m.copyExpression(fallback));
    preserveFunctions(m, [name]);
    return m.call(name, b.expandType(functionInfo.params).map((type, index) => m.local.get(index, type)), b.none);
  }

  private singleLoopBody(body: number, loop: number): boolean {
    const block = node<b.BlockInfo>(body, b.BlockId);
    return !!block && !block.name && block.children.length === 1 && block.children[0] === loop;
  }

  private endsWithLoop(body: number, loop: number): boolean {
    if (body === loop) return true;
    const block = node<b.BlockInfo>(body, b.BlockId);
    const tail = block?.children.at(-1);
    return block?.type === b.none && tail !== undefined && this.endsWithLoop(tail, loop);
  }

  /** Keep the original ordered loop callable only on the terminal path. */
  private outlineOrderedTail(result: number, ordered: number, original: b.FunctionInfo): number {
    const m = this.module;
    const header = node<b.BlockInfo>((b.getExpressionInfo(ordered) as b.LoopInfo).body, b.BlockId);
    const guard = header && node<b.IfInfo>(header.children[1], b.IfId);
    const remaining = header && guard && decrementingCounter(header, guard);
    if (!remaining) return result;
    const count = remaining.counter;
    const name = original.name + ".as-simd-ordered-tail";
    const locals = [...b.expandType(original.params), ...original.vars];
    // Keep the original local indices. The guarded paths can update cursors
    // before falling through, so each live value comes from the caller.
    if (locals.length > 8 || locals.some(type => type !== b.i32 && type !== b.i64 &&
        type !== b.f32 && type !== b.f64 && type !== b.v128) || m.getFunction(name)) return result;

    function replace(expr: number): number {
      if (expr === ordered) {
        // On an empty tail only the original's private count locals change.
        const call = m.call(name, locals.map((type, index) => m.local.get(index, type)), b.none);
        return m.if(m.local.get(count, b.i32), call);
      }
      const block = node<b.BlockInfo>(expr, b.BlockId);
      if (block && block.type === b.none && block.children.length) {
        const tail = replace(block.children.at(-1)!);
        return tail ? m.block(block.name || null, [...block.children.slice(0, -1), tail]) : 0;
      }
      const branch = node<b.IfInfo>(expr, b.IfId);
      if (!branch?.ifFalse || branch.type !== b.none) return 0;
      const fallback = replace(branch.ifFalse);
      return fallback ? m.if(branch.condition, branch.ifTrue, fallback) : 0;
    }
    const outlined = replace(result);
    if (!outlined) return result;
    m.addFunction(name, b.createType(locals), b.none, [], m.copyExpression(ordered));
    const previous = b.getPassArgument("no-inline");
    b.setPassArgument("no-inline", name);
    try {
      m.runPasses(["no-inline"]);
    } finally {
      b.setPassArgument("no-inline", previous);
    }
    return outlined;
  }

  private peelBinaryLoop(func: number, body: number[], count: number, saved: number,
    loopName: string, setting: string, fallback: () => number,
    phaseMinimums?: readonly (readonly [phase: number, minBlocks: number])[]): number {
    const splice = /^store-shuffle([1-9]|1[0-5])$/.exec(setting);
    if (splice) {
      const shifted = groupVectorStores(this.module, func, body, count, saved,
        loopName + "-as-simd-binary-store", 4, "end-pairs-desc",
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
        "paired-binary", undefined, 4096, { mode: "stores", phase: Number(splice[1]) });
      return shifted ? this.module.block(null, [shifted, fallback()]) : 0;
    }
    const peel = /^(store-)?(pairs|pipe)(4|8)$/.exec(setting);
    if (!peel) return 0;
    const label = loopName + "-as-simd-binary-peel";
    const [, storeAnchor, schedule, size] = peel;
    const width = Number(size);
    return alignLaneMap(this.module, func, body, count, saved, label, {
      width, minBlocks: 4096, maxSources: 2, wideLanes: true, unaryOps: false,
      side: storeAnchor ? "store" : "shared", aliasMode: "disjoint", phaseMinimums,
    }, fallback, () => groupVectorStores(this.module, func, body, count, saved,
      label + "-interior", width, schedule === "pairs" ? "end-pairs-desc" : "end-pipeline",
      (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
      "paired-binary", undefined, width * 2));
  }

  rollStencil(expr: number, func: number, schedule: StencilRoll): number {
    const loop = node<b.LoopInfo>(expr, b.LoopId);
    if (!loop || loop.type !== b.none) return 0;
    const header = node<b.BlockInfo>(loop.body, b.BlockId);
    const guard = header && node<b.IfInfo>(header.children[1], b.IfId);
    const control = header && guard && decrementingCounter(header, guard);
    const work = guard && node<b.BlockInfo>(guard.ifTrue, b.BlockId);
    const jump = work && node<b.BreakInfo>(work.children.at(-1) ?? 0, b.BreakId);
    if (!control || !work || jump?.name !== loop.name || jump.condition || jump.value) return 0;
    return rollStencilMask(this.module, func, work.children.slice(0, -1), control.counter, control.saved,
      loop.name + "-as-simd-rolling-stencil", schedule);
  }

  private rewriteLoop(
    expr: number, func: number, tail = false, grouped = true, reuseWindows = true, endIndex = true, sparse = true,
    align = true, banks?: ReadonlyMap<number, readonly number[]>, packedSum?: PackedByteSum,
  ): number {
    const loop = node<b.LoopInfo>(expr, b.LoopId);
    if (!loop || loop.type !== b.none) return expr;
    const patternFunc = this.forwardPatterns ? func : undefined;
    const repeatFunc = this.repeatCopy ? func : undefined;
    const vectorSchedule = this.copyWidth === undefined ? undefined : { func, width: this.copyWidth };
    if (!tail && (this.reverseBulk || this.reversePatterns)) {
      const reverse = bulkReverseVectorMemory(this.module, expr, this.reverseBulk, this.reversePatterns ? func : undefined);
      if (reverse !== expr) return reverse;
    }
    const header = node<b.BlockInfo>(loop.body, b.BlockId);
    const guard = node<b.IfInfo>(header?.children[1] || loop.body, b.IfId);
    if (!guard || guard.ifFalse) return expr;
    const strictDot = this.speedBuild && !tail
      ? /^(ordered|staged)(2|4|8)$/.exec(process.env["AS_SIMD_NATIVE_STRICT_DOT"] ?? "") : null;
    let counterIndex = -1,
      savedIndex = -1;
    let range: b.BinaryInfo | undefined;
    if (header) {
      const control = decrementingCounter(header, guard);
      if (!control) return expr;
      counterIndex = control.counter;
      savedIndex = control.saved;
    } else {
      range = node<b.BinaryInfo>(guard.condition, b.BinaryId);
      if (range?.op === b.GeUInt32 && process.env["AS_SIMD_BYTE_INDEX_BULK"] === "1" &&
          process.env["AS_SIMD_BULK_MEMORY"] !== "0")
        return bulkRemainingBytes(this.module, expr, loop.name, guard.ifTrue, range, patternFunc, repeatFunc, vectorSchedule) ?? expr;
      if (
        !range ||
        ![b.LtSInt32, b.LtUInt32, b.LeSInt32, b.LeUInt32].includes(range.op) &&
          !(strictDot && range.op === b.GeUInt32)
      )
        return expr;
    }
    const work = node<b.BlockInfo>(guard.ifTrue, b.BlockId);
    if (!work?.children.length) return expr;
    const jump = node<b.BreakInfo>(
      work.children[work.children.length - 1],
      b.BreakId,
    );
    if (!jump || jump.name !== loop.name || jump.condition || jump.value)
      return expr;
    const body = work.children.slice(0, -1);
    const firDot = header && grouped && !tail && this.speedBuild && firDotProfile();
    if (firDot) {
      const packed = dotFirLoads(this.module, func, body, counterIndex, savedIndex, loop.name, firDot);
      if (packed) return this.module.block(null, [packed, expr]);
    }
    const firWidth = header && grouped && !tail && firRollingWidth(this.speedBuild);
    if (firWidth) {
      const rolled = rollFirLoads(this.module, func, body, counterIndex, savedIndex, loop.name, firWidth);
      if (rolled) return this.module.block(null, [rolled, expr]);
    }
    if (header && grouped && !tail && this.boxWindow?.inputs.size && body.length) {
      for (let index = 0; index < body.length; index++) {
        const store = node<b.StoreInfo>(body[index], b.StoreId);
        const box = store && this.boxWindow.inputs.get(store.value);
        if (!box) continue;
        const fast = reuseBoxRows(this.module, func, body, index, box, counterIndex, savedIndex, loop.name,
          this.boxWindow.width, this.boxWindow.minimum);
        if (fast) return this.module.block(null, [fast, expr]);
      }
    }
    if (strictDot) {
      const dot = scheduleStrictFloatDot(this.module, func, body, loop.name + "-as-simd-strict-dot",
        guard.condition, counterIndex, savedIndex, Number(strictDot[2]), strictDot[1] === "staged");
      if (dot) return this.module.block(null, [dot, expr]);
    }
    if (header && grouped && !tail && this.floatSigns) {
      const fast = scheduleFloatSigns(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-float-sign", this.floatSigns);
      if (fast) return this.module.block(null, [fast, expr]);
    }
    if (range?.op === b.GeUInt32) return expr;
    const engine = process.env["AS_SIMD_ENGINE"];
    const target = simdTarget();
    if (this.speedBuild && header && grouped && !tail && (target === "x64" || target === "arm64") && engine === "wago" &&
        wagoPluginEnabled("span-stream")) {
      const fast = wagoSpan(this.module, func, body, counterIndex, savedIndex);
      if (fast) return this.module.block(null, [fast, expr]);
    }
    const wideStream = process.env["AS_SIMD_WIDE_STREAM"];
    if (this.speedBuild && header && grouped && !tail && target === "x64" && engine === "wago" &&
        wideIntrinsicsEnabled() && (wideStream === "32" || wideStream === "64")) {
      const fast = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-wide-stream", 8, wideStream === "32" ? "wide32" : "wide64",
        (expr, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(expr));
      if (fast) return this.module.block(null, [fast, expr]);
    }
    if (this.speedBuild && header && grouped && !tail) {
      const scaleSetting = process.env["AS_SIMD_NATIVE_FLOAT_SCALE"];
      const tunedF64Steps = scaleSetting === undefined && engine === "jsc" && target === "arm64" ? 3 : 0;
      const scaleWidth = tunedF64Steps ? 8 : Number(scaleSetting);
      if ([1, 2, 4, 8].includes(scaleWidth)) {
        const scale = scheduleNativeFloatScale(this.module, func, body, counterIndex, savedIndex,
          loop.name + "-as-simd-native-float-scale", scaleWidth, tunedF64Steps);
        if (scale) return this.module.block(null, [scale, expr]);
      }
    }
    if (this.speedBuild && header && grouped && !tail && this.deltaCount) {
      const fast = batchDeltaCount(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-delta-count", this.deltaCount);
      if (fast) return this.module.block(null, [fast, expr]);
    }
    if (header && grouped && !tail && (this.population || this.populationStores)) {
      const fast = batchPopulationStream(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-population", this.population, this.populationStores);
      if (fast) return this.module.block(null, [fast, expr]);
    }
    if (this.speedBuild && header && grouped && !tail && (this.recordCount || this.sparseRecords || this.shuffleSampledRecords)) {
      const label = loop.name + "-as-simd-native-record-count";
      const sparse = this.sparseRecords && batchNativeRecordCount(this.module, func, body, counterIndex, savedIndex,
        label + "-sparse", this.sparseRecords, { minimum: 4096 });
      if (this.shuffleSampledRecords) {
        const packed = batchNativeRecordCount(this.module, func, body, counterIndex, savedIndex, label, "shuffle4");
        if (packed) return this.module.block(null, [...(sparse ? [sparse] : []), packed, expr]);
      }
      const mixed = this.mixedRecordRange && batchNativeRecordCount(this.module, func, body, counterIndex, savedIndex,
        label + "-mixed", "mixed8", this.mixedRecordRange);
      const fast = this.recordCount &&
        batchNativeRecordCount(this.module, func, body, counterIndex, savedIndex, label, this.recordCount);
      if (sparse || mixed || fast)
        return this.module.block(null, [...(sparse ? [sparse] : []), ...(mixed ? [mixed] : []), ...(fast ? [fast] : []), expr]);
    }
    const groupOption = process.env["AS_SIMD_GROUPED_STORES"];
    if (this.speedBuild && header && grouped && !tail && body.length && target === "arm64" && engine === "wago" &&
        groupOption === undefined && process.env["AS_SIMD_GROUPED_FORWARD_OVERLAP"] !== "0" &&
        process.env["AS_SIMD_STREAM_PRESET"] !== "0" && process.env["AS_SIMD_END_PIPELINE"] === undefined &&
        process.env["AS_SIMD_UNROLL_FACTOR"] === undefined && process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined &&
        !this.forwardOverlapFallbacks.has(expr)) {
      const fast = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-forward-overlap", 8, "end-pipeline",
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
        "forward-overlap", undefined, 4096);
      if (fast) {
        this.forwardOverlapFallbacks.add(expr);
        try {
          const fallback = this.rewriteLoop(expr, func, tail, grouped, reuseWindows, endIndex, sparse, align, banks, packedSum);
          return this.module.block(null, [fast, fallback]);
        } finally {
          this.forwardOverlapFallbacks.delete(expr);
        }
      }
    }
    const localGroupSetting = process.env["AS_SIMD_GROUPED_LOCALS"];
    const defaultLocalGroup = localGroupSetting === undefined && groupOption === undefined &&
      process.env["AS_SIMD_UNROLL_FACTOR"] === undefined && process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined &&
      target === "arm64" && engine === "wago";
    const defaultLocalMode = loop.name.endsWith("-as-simd-fused-map") ? "4e" : "4r";
    const exactFusedMap = loop.name.includes("-exact-") && loop.name.endsWith("-as-simd-fused-map");
    const defaultExactGroup = exactMapSchedule(target, engine) === "staged" &&
      localGroupSetting === undefined && groupOption === undefined &&
      process.env["AS_SIMD_UNROLL_FACTOR"] === undefined && process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined;
    const exactLocalMode = process.env["AS_SIMD_EXACT_MAP_LOADS"] ?? (defaultExactGroup ? "4e" : "");
    const exactLocalGroup = exactFusedMap ? /^([24])([re]?)$/.exec(exactLocalMode) : null;
    const localGroup = exactLocalGroup ?? /^([24])([re]?)$/.exec(localGroupSetting ?? (defaultLocalGroup ? defaultLocalMode : ""));
    if (this.speedBuild && header && grouped && !tail && body.length && localGroup) {
      const mode = localGroup[2] === "e" ? "locals-end-desc" : localGroup[2] === "r" ? "locals-desc" : "locals";
      const fast = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-grouped-locals", Number(localGroup[1]), mode,
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
        exactLocalGroup ? "masked-exact-blend" : defaultLocalGroup ? "masked-blend" : undefined);
      if (fast) return this.module.block(null, [fast, expr]);
    }
    const widenPreset = target === "arm64" && groupOption === undefined &&
      process.env["AS_SIMD_UNROLL_FACTOR"] === undefined &&
      process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined
      ? engine === "wago" ? "pairs8" : engine === "jsc" ? "jsc4" : "" : "";
    const widenSetting = process.env["AS_SIMD_WIDEN_STREAM"];
    const widen = /^(pairs|zip|repeat|jsc)(2|4|8)$/.exec(widenSetting ?? widenPreset);
    if (this.speedBuild && header && grouped && !tail && widen) {
      const selection = widen[1] as "pairs" | "zip" | "repeat" | "jsc";
      const fast = scheduleWideningStream(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-widen-pairs", Number(widen[2]), selection, widenSetting === undefined ? 2 : 3);
      if (fast) return this.module.block(null, [
        fast, this.rewriteLoop(expr, func, tail, false, reuseWindows, endIndex, sparse, align),
      ]);
    }
    const pipeline = process.env["AS_SIMD_MIXED_PIPELINE"];
    const blend = process.env["AS_SIMD_AVERAGE_PIPELINE"];
    const blendStore = blend === undefined && target === "arm64" && engine === "v8" && header && grouped && !tail && body.length &&
      process.env["AS_SIMD_UNROLL_FACTOR"] === undefined && process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined
      ? node<b.StoreInfo>(body[0], b.StoreId) : undefined;
    const blendPreset = blendStore && signedQuarterHalfUp(this.module, blendStore.value);
    const blendSchedule = blend === "simd" || blendPreset ? "average-control" : blend === "mixed2" ? "average2" :
      blend === "mixed4" ? "average4" : undefined;
    // The bit-rotate mixer gained over its matched serial control at
    // both measured sizes. Leave the denser hash and shuffle chains on
    // their previous schedules, and keep short spans on the normal loop.
    const tuneRotateMixer = pipeline === undefined && target === "arm64" && engine === "wago" &&
      process.env["AS_SIMD_MIXED_ROTATES"] === undefined &&
      process.env["AS_SIMD_MIXED_PIPELINE_ORDER"] === undefined &&
      process.env["AS_SIMD_MIXED_WORD_MEMORY"] === undefined;
    const interleave = tuneRotateMixer ? 4 : Number(pipeline);
    const enableMixed = process.env["AS_SIMD_MIXED_LANES"] !== "0";
    const maskedMixerSetting = process.env["AS_SIMD_MASKED_MIXER"];
    const runtimeMask = body.length === 5;
    let defaultMaskedMixer: "vector" | "words" | "all-vector" | "split" | undefined;
    if (target === "arm64") {
      if (engine === "v8") defaultMaskedMixer = runtimeMask ? "words" : "split";
      else if (engine === "jsc") defaultMaskedMixer = runtimeMask ? "all-vector" : "vector";
      else if (engine === "wago") defaultMaskedMixer = "vector";
    } else if (target === "x64" && !runtimeMask) {
      if (engine === "v8" || engine === "wago") defaultMaskedMixer = "split";
      else if (engine === "jsc") defaultMaskedMixer = "vector";
    }
    const tunedMaskedMixer = maskedMixerSetting === undefined && defaultMaskedMixer !== undefined &&
      groupOption === undefined && pipeline === undefined &&
      process.env["AS_SIMD_UNROLL_FACTOR"] === undefined && process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined &&
      process.env["AS_SIMD_MIXED_PIPELINE_ORDER"] === undefined && process.env["AS_SIMD_MIXED_WORD_MEMORY"] === undefined;
    const maskedMixer = maskedMixerSetting ?? (tunedMaskedMixer ? defaultMaskedMixer : undefined);
    if (this.speedBuild && header && grouped && !tail && (body.length === 4 || runtimeMask) &&
        (maskedMixer === "control" || enableMixed && (maskedMixer === "vector" || maskedMixer === "words" ||
          maskedMixer === "all-vector" || maskedMixer === "all-words" ||
          maskedMixer === "split" || maskedMixer === "parallel" || maskedMixer === "split-parallel"))) {
      const staged = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-masked-mixer", 4, "interleaved-words",
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
        `masked-mixer-${maskedMixer}`, tunedMaskedMixer && runtimeMask ? 16384 : undefined, tunedMaskedMixer ? 4096 : 128);
      if (staged) return this.module.block(null, [staged, expr]);
    }
    const seedPipeline = process.env["AS_SIMD_SHARED_SEED_PIPELINE"] ??
      (target === "x64" && engine === "jsc" && pipeline === undefined && groupOption === undefined &&
        process.env["AS_SIMD_UNROLL_FACTOR"] === undefined && process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined &&
        process.env["AS_SIMD_MIXED_WORD_MODE"] === undefined && process.env["AS_SIMD_MIXED_WORD_MEMORY"] === undefined &&
        process.env["AS_SIMD_MIXED_TWO_LOADS"] === undefined ? "words" : undefined);
    if (this.speedBuild && header && grouped && !tail && enableMixed && body.length === 4 &&
        (seedPipeline === "serial" || seedPipeline === "vector" || seedPipeline === "ahead" || seedPipeline === "words")) {
      const staged = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-seed-" + seedPipeline, 4, "interleaved-words",
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
        `seed-${seedPipeline}`, undefined, 128);
      if (staged) return this.module.block(null, [
        staged, this.rewriteLoop(expr, func, tail, false, reuseWindows, endIndex, sparse, align),
      ]);
    }
    const i64Product = i64ProductProfile(this.speedBuild);
    if (header && grouped && !tail && body.length && enableMixed && i64Product && i64Product !== "control") {
      const schedule = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-i64-product", 4, "interleaved-words",
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
        `i64-product-${i64Product}`, undefined, 128);
      if (schedule) return this.module.block(null, [schedule, expr]);
    }
    if (this.speedBuild && header && grouped && !tail && body.length && (blendSchedule || interleave === 4 || interleave === 8) &&
        groupOption === undefined && (blendSchedule === "average-control" || enableMixed)) {
      const stage = (width: number, selection: "average-control" | "average2" | "average4" | "rotate-mixer" | undefined) =>
        groupVectorStores(this.module, func, body, counterIndex, savedIndex,
          loop.name + "-as-simd-mixed-pipeline", width, "interleaved-words",
          (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
          selection, undefined, selection ? 4096 : undefined);
      const staged = (blendSchedule ? stage(4, blendSchedule) : 0) ||
        (enableMixed && (interleave === 4 || interleave === 8) ? stage(interleave, tuneRotateMixer ? "rotate-mixer" : undefined) : 0);
      if (staged) return this.module.block(null, [
        staged, this.rewriteLoop(expr, func, tail, false, reuseWindows, endIndex, sparse, align),
      ]);
    }
    if (this.speedBuild && header && grouped && !tail && body.length &&
        target === "arm64" && (engine === "jsc" || engine === "wago") &&
        groupOption === undefined &&
        process.env["AS_SIMD_UNROLL_FACTOR"] === undefined &&
        process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined) {
      const label = loop.name + "-as-simd-grouped-stores";
      const copy = (store: number, offsets: Map<number, number>, index: number) =>
        new InductionOffsets(this.module, offsets, index).copy(store);
      let staged = engine === "wago" && process.env["AS_SIMD_FLOAT_EDGE_STAGES"] !== "0"
        ? groupVectorStores(this.module, func, body, counterIndex, savedIndex, label, 2, "float-edges", copy, "f64-edges") : 0;
      if (!staged && process.env["AS_SIMD_FLOAT_STAGES"] !== "0")
        staged = groupVectorStores(this.module, func, body, counterIndex, savedIndex, label,
          engine === "wago" ? 2 : 4, "float-stages", copy, "f32-root");
      if (staged) return this.module.block(null, [
        staged, this.rewriteLoop(expr, func, tail, false, reuseWindows, true, true, align),
      ]);
    }
    // Let exact aliases use the skip-store loop before an aligned loop consumes them.
    if (header && grouped && !tail && sparse && body.length && target === "arm64" &&
        (engine === "v8" || engine === "jsc" || engine === "wago") &&
        process.env["AS_SIMD_GROUPED_STORES"] === undefined && process.env["AS_SIMD_FIXED_POINT_MAPS"] !== "0" &&
        process.env["AS_SIMD_SPARSE_UPDATES"] !== "0") {
      const fast = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-fixed-point", 8, "fixed-point",
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
        undefined, undefined, engine === "wago" ? 4096 : 16384);
      if (fast) return this.module.block(null, [
        fast, this.rewriteLoop(expr, func, tail, grouped, reuseWindows, endIndex, false, align),
      ]);
    }
    const orderedMap = (kind: "ordered-relative" | "ordered-bitwise" | "ordered-cursor" | "ordered-cursor-relative",
      width = 4, minimum = 4096, selection?: "cursor-parity") => {
      if (!this.speedBuild || !header || !grouped || tail || groupOption !== undefined ||
          this.orderedMapFallbacks.has(expr)) return 0;
      const fast = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-" + kind, width, kind,
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
        selection, undefined, minimum);
      if (!fast) return 0;
      this.orderedMapFallbacks.add(expr);
      try {
        const fallback = this.rewriteLoop(expr, func, tail, grouped, reuseWindows, endIndex, sparse, align);
        return this.module.block(null, [fast, fallback]);
      } finally {
        this.orderedMapFallbacks.delete(expr);
      }
    };
    const cursorSetting = process.env["AS_SIMD_ORDERED_CURSOR_MAPS"];
    const cursorMap = target === "x64" && /^(forward|relative)(4|8)$/.exec(cursorSetting ?? "");
    if (cursorMap) {
      const kind = cursorMap[1] === "relative" ? "ordered-cursor-relative" : "ordered-cursor";
      const fast = orderedMap(kind, Number(cursorMap[2]), 1024);
      if (fast) return fast;
    }
    const wagoParityCursor = target === "x64" && engine === "wago" && cursorSetting === "parity";
    if (wagoParityCursor) {
      const fast = orderedMap("ordered-cursor", 4, 1024, "cursor-parity");
      if (fast) return fast;
    }
    const relativeMaps = process.env["AS_SIMD_ORDERED_RELATIVE_MAPS"];
    const tunedRelativeMaps = relativeMaps === undefined && process.env["AS_SIMD_STREAM_PRESET"] !== "0" &&
      process.env["AS_SIMD_UNARY_STREAM_SCHEDULE"] === undefined && process.env["AS_SIMD_UNROLL_FACTOR"] === undefined &&
      process.env["AS_SIMD_STREAM_FACTOR"] === undefined;
    if (target === "arm64" && engine === "wago" && (relativeMaps === "1" || tunedRelativeMaps)) {
      const fast = orderedMap("ordered-relative");
      if (fast) return fast;
    }
    const unaryPreset = target === "arm64" && engine === "wago" &&
      process.env["AS_SIMD_STREAM_PRESET"] !== "0" && process.env["AS_SIMD_END_INDEX"] !== "0" &&
      process.env["AS_SIMD_END_PIPELINE"] !== "0" && process.env["AS_SIMD_GROUP_CURSOR"] !== "1" &&
      process.env["AS_SIMD_UNROLL_FACTOR"] === undefined && process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined;
    const portableUnary = this.speedBuild && portableProfile() &&
      !!(this.module.getFeatures() & b.Features.SIMD128) &&
      process.env["AS_SIMD_STREAM_PRESET"] !== "0" && process.env["AS_SIMD_END_INDEX"] !== "0" &&
      process.env["AS_SIMD_END_PIPELINE"] !== "0" && process.env["AS_SIMD_GROUP_CURSOR"] !== "1" &&
      process.env["AS_SIMD_UNROLL_FACTOR"] === undefined &&
      process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined;
    const unarySchedule = /^(end|pipe)(4|8)$/.exec(
      process.env["AS_SIMD_UNARY_STREAM_SCHEDULE"] ?? (unaryPreset || portableUnary ? "pipe4" : ""));
    if (this.speedBuild && header && grouped && !tail && body.length && groupOption === undefined && unarySchedule) {
      const schedule = (name: string, minimum: number) => groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        name, Number(unarySchedule[2]),
        unarySchedule[1] === "pipe" ? "end-pipeline" : "end-pairs-desc",
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
        "single-input", undefined, minimum);
      const fast = schedule(loop.name + "-as-simd-unary-stream", 4096);
      if (fast) {
        const fallback = () => this.rewriteLoop(expr, func, tail, false, reuseWindows, endIndex, sparse, align);
        const shiftOption = process.env["AS_SIMD_UNARY_SHIFTED_STREAM"];
        const shiftPhase = process.env["AS_SIMD_UNARY_SHIFTED_PHASE"];
        const measuredShift = shiftOption === undefined && shiftPhase === undefined && unaryPreset &&
          process.env["AS_SIMD_UNARY_STREAM_ALIGN"] !== "1";
        const shiftMode = measuredShift ? "loads" : shiftOption;
        const phase = Number(shiftPhase ?? "1");
        const shifted = align && (shiftMode === "loads" || shiftMode === "stores" || shiftMode === "both") &&
          Number.isInteger(phase) && phase >= 1 && phase <= 15 ? groupVectorStores(this.module, func, body,
            counterIndex, savedIndex, loop.name + "-as-simd-unary", 4, "end-pairs-desc",
            (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
            "single-input", undefined, 4096, { mode: shiftMode, phase, measured: measuredShift }) : 0;
        if (shifted) return this.module.block(null, [fast, shifted, fallback()]);
        const peeled = align && process.env["AS_SIMD_UNARY_STREAM_ALIGN"] === "1"
          ? alignLaneMap(this.module, func, body, counterIndex, savedIndex, loop.name + "-pipeline", {
            width: Number(unarySchedule[2]), minBlocks: 4096, maxSources: 1, wideLanes: true,
            unaryOps: false, side: "shared", aliasMode: "allow",
          }, fallback, () => schedule(loop.name + "-as-simd-unary-interior", Number(unarySchedule[2]))) : 0;
        return this.module.block(null, [fast, peeled || fallback()]);
      }
    }
    const resultPipeline = target === "arm64" ? this.resultPipeline : undefined;
    const lookahead = target === "x64" ? process.env["AS_SIMD_STREAM_LOOKAHEAD"] : undefined;
    const lookaheadKind = lookahead === "late2" || lookahead === "late4" ? "end-late-loads" :
      lookahead === "all4" ? "end-quad-loads" : undefined;
    if (this.speedBuild && header && grouped && !tail && body.length &&
        groupOption === undefined && (resultPipeline || lookaheadKind) && !this.resultPipelineFallbacks.has(expr)) {
      const fast = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + (lookaheadKind ? "-as-simd-lookahead" : "-as-simd-binary-result-pipeline"),
        resultPipeline ? Number(resultPipeline[2]) : lookahead === "late2" ? 4 : 8,
        lookaheadKind ?? (resultPipeline?.[1] ? "end-pipeline" : "end-result-pipeline"),
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
        lookaheadKind ? undefined : "paired-binary", undefined, lookaheadKind ? 1024 : 4096);
      if (fast) {
        this.resultPipelineFallbacks.add(expr);
        try {
          return this.module.block(null, [
            fast, this.rewriteLoop(expr, func, tail, grouped, reuseWindows, endIndex, sparse, align),
          ]);
        } finally {
          this.resultPipelineFallbacks.delete(expr);
        }
      }
    }
    const laneAlignment = process.env["AS_SIMD_ALIGN_LANE_MAPS"];
    const alignment = laneAlignment ?? process.env["AS_SIMD_ALIGN_BYTE_MAPS"];
    const inPlace = process.env["AS_SIMD_ALIGN_IN_PLACE"];
    const nativeAlignment = alignment === undefined && target === "arm64";
    const nativeV8Alignment = nativeAlignment && inPlace !== "0" && engine === "v8";
    const nativeInPlace = nativeV8Alignment && inPlace === undefined;
    const alignedPreset = nativeAlignment && (engine === "jsc" || engine === "wago" || nativeV8Alignment);
    const width = Number(alignedPreset ? process.env["AS_SIMD_ALIGNMENT_WIDTH"] ?? 4 : alignment);
    if (align && header && !tail && body.length && [1, 2, 4, 8].includes(width)) {
      const anchor = process.env["AS_SIMD_ALIGNMENT_ANCHOR"];
      const options = { width, minBlocks: alignedPreset ? 4096 : 32,
        maxSources: alignedPreset && engine === "wago" ? 1 : 2,
        wideLanes: alignedPreset || laneAlignment !== undefined,
        unaryOps: alignedPreset && (engine === "v8" || engine === "jsc") &&
          process.env["AS_SIMD_ALIGN_UNARY_OPS"] !== "0",
        side: anchor === "load" || anchor === "store" || anchor === "either" ? anchor : "shared",
        unarySide: alignedPreset && !nativeInPlace && anchor === undefined ? engine === "wago" ? "either" : "store" : undefined,
        aliasMode: nativeInPlace || inPlace === "only" ? "require" :
          inPlace === "1" || (inPlace === undefined && alignedPreset) ? "allow" : "disjoint",
      } as const;
      const fallback = () => this.rewriteLoop(expr, func, tail, grouped, reuseWindows, endIndex, sparse, false);
      const ordinary = () => alignLaneMap(this.module, func, body, counterIndex, savedIndex, loop.name, options, fallback);
      const peel = process.env["AS_SIMD_BINARY_PEEL"];
      if (this.speedBuild && grouped && target === "arm64" && (engine === "v8" || engine === "jsc")) {
        const store = node<b.StoreInfo>(body[0], b.StoreId);
        const op = store && node<b.BinaryInfo>(store.value, b.BinaryId)?.op;
        const tuned = peel === undefined && engine === "v8";
        const layout = peel ?? (!tuned ? "" : op === b.AddSatSVecI16x8 ? "pipe8" :
          op === b.SubVecI16x8 ? "pipe4" : op === b.AvgrUVecI8x16 ? "pairs4" : "");
        if (layout) {
          const phaseMinimums = tuned ? [[op === b.SubVecI16x8 ? 2 : 8, 65536]] as const : undefined;
          const peeled = this.peelBinaryLoop(func, body, counterIndex, savedIndex, loop.name,
            layout, () => ordinary() || fallback(), phaseMinimums);
          if (peeled) return peeled;
        }
      }
      const fast = ordinary();
      if (fast) return fast;
    }
    const runtimeMorphology = header && reuseWindows && !tail && nativeRuntimeMorphology(this.speedBuild);
    if (runtimeMorphology) {
      const fast = reuseNativeWindows(this.module, func, body, counterIndex, savedIndex, loop.name,
        runtimeMorphology.schedule, runtimeMorphology);
      if (fast) return this.module.block(null, [fast, expr]);
    }
    const binaryWindows = header && reuseWindows && !tail && nativeBinaryWindowSchedule(this.speedBuild);
    if (binaryWindows) {
      const fast = reuseNativeWindows(this.module, func, body, counterIndex, savedIndex, loop.name, binaryWindows);
      if (fast) return this.module.block(null, [fast, expr]);
    }
    if (header && reuseWindows && !tail) {
      const box = nativeBoxSumSchedule(this.speedBuild);
      const fast = box && reuseNativeWindows(this.module, func, body, counterIndex, savedIndex, loop.name, box);
      if (fast) return this.module.block(null, [fast, this.rewriteLoop(expr, func, tail, grouped, false, true, true, align)]);
    }
    const windows = header && reuseWindows && !tail && nativeWindowSchedule(this.speedBuild);
    if (windows) {
      const fast = reuseNativeWindows(this.module, func, body, counterIndex, savedIndex, loop.name, windows);
      if (fast) return this.module.block(null, [fast, this.rewriteLoop(expr, func, tail, grouped, false, true, true, align)]);
    }
    if (target === "x64" && engine === "wago" && process.env["AS_SIMD_ORDERED_BITWISE"] !== "0") {
      const fast = orderedMap("ordered-bitwise");
      if (fast) return fast;
    }
    const sparseOption = process.env["AS_SIMD_SPARSE_UPDATES"];
    const neutralUpdateBlocks = sparseOption === undefined
      ? target === "arm64" && (engine === "v8" || engine === "jsc" || engine === "wago") ? 4096
        : target === "x64" && engine === "wago" ? 65536 : undefined
      : undefined;
    if (header && grouped && !tail && sparse && body.length && groupOption === undefined &&
        (sparseOption === "1" || sparseOption === "2" || neutralUpdateBlocks !== undefined)) {
      const mode = neutralUpdateBlocks !== undefined
        ? target === "arm64" ? "neutral-update" : "neutral-pcm"
        : sparseOption === "2" ? "resumable-sparse" : "adaptive-sparse";
      const fast = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + (mode === "adaptive-sparse" ? "-as-simd-sparse-adaptive" : "-as-simd-sparse-resume"),
        engine === "wago" ? 8 : 4, mode,
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
        undefined, undefined, neutralUpdateBlocks);
      if (fast) {
        const fallback = () => this.module.block(null, [
          fast, this.rewriteLoop(expr, func, tail, grouped, reuseWindows, endIndex, false, align),
        ]);
        const stream = process.env["AS_SIMD_TERNARY_PARITY_STREAM"];
        const store = node<b.StoreInfo>(body[0], b.StoreId);
        const parity = store && node<b.BinaryInfo>(store.value, b.BinaryId)?.op === b.XorVec128;
        if (this.speedBuild && align && target === "arm64" && engine === "wago" &&
            mode === "neutral-update" && parity && stream !== "0") {
          const label = loop.name + "-as-simd-parity";
          const copyAt = (store: number, offsets: Map<number, number>, index: number) =>
            new InductionOffsets(this.module, offsets, index).copy(store);
          const shifted = /^shift([1-9]|1[0-5])$/.exec(stream ?? "");
          if (shifted) {
            const schedule = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
              label, 4, "fold-end-pipeline", copyAt, undefined, undefined, 4096,
              { mode: "xor-delta", phase: Number(shifted[1]) });
            if (schedule) return this.module.block(null, [schedule, fallback()]);
          }
          const peel = (width: number, otherwise: () => number,
            phaseMinimums?: readonly (readonly [phase: number, minBlocks: number])[]) => {
            const entry = stream === undefined ? `${label}-${width}` : label;
            return alignLaneMap(this.module, func, body, counterIndex, savedIndex, entry, {
              width, minBlocks: 4096, maxSources: 3, wideLanes: false, unaryOps: false,
              side: "shared", aliasMode: "require", phaseMinimums,
            }, otherwise, () => groupVectorStores(this.module, func, body, counterIndex, savedIndex,
              entry + "-interior", width, "fold-end-pipeline", copyAt, undefined, undefined, width * 2));
          };
          if (stream === undefined) {
            const medium = () => peel(8, fallback, [[1, 4096], [2, 4096], [8, 4096]]) || fallback();
            return peel(4, medium, [[1, 65536], [2, 65536]]) || medium();
          }
          const peeled = /^peel(4|8)$/.exec(stream);
          if (peeled) return peel(Number(peeled[1]), fallback) || fallback();
        }
        return fallback();
      }
    }
    const bitwiseTiles = process.env["AS_SIMD_BITWISE_END_TILES"];
    if (this.speedBuild && header && grouped && endIndex && !tail && body.length && groupOption === undefined &&
        (bitwiseTiles === "4" || bitwiseTiles === "8" || bitwiseTiles === "paired4")) {
      const fast = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-bitwise-end-tiles", bitwiseTiles === "8" ? 8 : 4, "end-tiles-desc",
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
        bitwiseTiles === "paired4" ? "paired-binary" : "bitwise-pair", undefined, 4096);
      if (fast) return this.module.block(null, [fast,
        this.rewriteLoop(expr, func, tail, grouped, reuseWindows, false, sparse, align)]);
    }
    if (header && grouped && endIndex && !tail && body.length && target === "arm64" && engine === "wago" &&
        groupOption === undefined && process.env["AS_SIMD_END_INDEX"] !== "0" &&
        process.env["AS_SIMD_STREAM_PRESET"] !== "0" &&
        process.env["AS_SIMD_UNROLL_FACTOR"] === undefined &&
        process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined &&
        process.env["AS_SIMD_GROUP_CURSOR"] !== "1") {
      const copyAt = (store: number, offsets: Map<number, number>, index: number) =>
        new InductionOffsets(this.module, offsets, index).copy(store);
      const shiftOption = process.env["AS_SIMD_BINARY_SHIFTED_STREAM"];
      const phaseOption = process.env["AS_SIMD_BINARY_SHIFTED_PHASE"];
      const measuredShift = shiftOption === undefined && phaseOption === undefined;
      const shiftPhase = Number(phaseOption ?? "1");
      const shift = (mode: "first-input" | "second-input" | "both-inputs" | "late-inputs", phase: number) =>
        groupVectorStores(this.module, func, body, counterIndex, savedIndex,
          loop.name + (measuredShift ? `-as-simd-binary-${mode}-${phase}` : "-as-simd-binary"), 4,
          "end-pairs-desc", copyAt, "paired-binary", undefined, 4096, { mode, phase, measured: measuredShift });
      const shifted: number[] = [];
      if (this.speedBuild) {
        if (measuredShift)
          shifted.push(shift("both-inputs", 1), shift("late-inputs", 1), shift("late-inputs", 2));
        else if ((shiftOption === "first-input" || shiftOption === "second-input" ||
            shiftOption === "both-inputs" || shiftOption === "late-inputs") &&
            Number.isInteger(shiftPhase) && shiftPhase >= 1 && shiftPhase <= 15)
          shifted.push(shift(shiftOption, shiftPhase));
      }
      const pipelineOption = process.env["AS_SIMD_END_PIPELINE"];
      const forcedWidth = pipelineOption === "4" ? 4 : pipelineOption === "8" ? 8 : undefined;
      const topStore = node<b.StoreInfo>(body[0], b.StoreId);
      const pipelineOp = topStore && node<b.BinaryInfo>(topStore.value, b.BinaryId)?.op;
      const pairedMinimum = forcedWidth || pipelineOp === b.AvgrUVecI8x16 ? 32768 :
        pipelineOp === b.SubVecI16x8 ? 65536 : undefined;
      const pipeline = this.speedBuild && (forcedWidth || pipelineOption === undefined) ?
        (pairedMinimum ? groupVectorStores(this.module, func, body, counterIndex, savedIndex,
          loop.name + "-as-simd-end-pipeline", forcedWidth ?? 4, "end-pipeline",
          copyAt, "paired-binary", undefined, pairedMinimum) : 0) ||
        groupVectorStores(this.module, func, body, counterIndex, savedIndex,
          loop.name + "-as-simd-fold-end-pipeline", forcedWidth ?? 8, "fold-end-pipeline",
          copyAt, undefined, undefined, 32768) : 0;
      const tiled = this.speedBuild && bitwiseTiles === undefined && process.env["AS_SIMD_END_PAIRS"] !== "0"
        ? groupVectorStores(this.module, func, body, counterIndex, savedIndex,
          loop.name + "-as-simd-end-tiles", 4, "end-tiles-desc",
          copyAt, "paired-binary", 8192, 4096) : 0;
      const folded = process.env["AS_SIMD_FOLD_END_INDEX"] !== "0"
        ? groupVectorStores(this.module, func, body, counterIndex, savedIndex,
          loop.name + "-as-simd-fold-end-index", 4, "fold-end-index",
          copyAt, undefined, 4096) : 0;
      const paired = process.env["AS_SIMD_END_PAIRS"] !== "0"
        ? groupVectorStores(this.module, func, body, counterIndex, savedIndex,
          loop.name + "-as-simd-end-pairs", 4, "end-pairs",
          copyAt, "paired-binary", 16384, 4096) : 0;
      const fast = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-end-index", 4, "end-index",
        copyAt, undefined, undefined, 4096);
      // Preserve the larger-buffer schedule and the original tail for unsafe spans.
      const schedules = [...shifted, pipeline, tiled, folded, paired, fast].filter(Boolean);
      if (schedules.length) {
        const fallback = () => this.module.block(null, [
          ...schedules, this.rewriteLoop(expr, func, tail, grouped, reuseWindows, false, sparse, align),
        ]);
        const peelSetting = process.env["AS_SIMD_BINARY_PEEL"];
        const tunedPeel = peelSetting === undefined && measuredShift;
        if (this.speedBuild && align) {
          const phaseMinimums = !tunedPeel ? undefined :
            pipelineOp === b.AndNotVec128 ? [[1, 4096], [2, 4096], [8, 4096]] as const :
            pipelineOp === b.AddSatSVecI16x8 ? [[2, 4096], [8, 4096]] as const :
            [[2, 65536], [8, 4096]] as const;
          const aligned = this.peelBinaryLoop(func, body, counterIndex, savedIndex, loop.name,
            peelSetting ?? (tunedPeel ? "pipe8" : ""), fallback, phaseMinimums);
          if (aligned) return aligned;
        }
        return fallback();
      }
    }
    if (header && grouped && !tail && body.length && target === "x64" &&
        process.env["AS_SIMD_BITWISE_LOADS"] === "1" && (engine === "wago" || engine === "jsc")) {
      const fast = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-grouped-bitwise-loads", engine === "wago" ? 4 : 8, "bitwise-loads-desc",
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store));
      if (fast) return this.module.block(null, [fast, this.rewriteLoop(expr, func, tail, false, reuseWindows, true, true, align)]);
    }
    if (this.speedBuild && header && grouped && !tail && body.length && target === "arm64" && engine === "jsc" &&
        groupOption === undefined && process.env["AS_SIMD_FOLD_TILED"] !== "0" &&
        process.env["AS_SIMD_STREAM_PRESET"] !== "0" && process.env["AS_SIMD_UNROLL_FACTOR"] === undefined &&
        process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined && process.env["AS_SIMD_GROUP_CURSOR"] !== "1") {
      const fast = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-grouped-stores", 8, "fold-tiled",
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
        undefined, undefined, 65536);
      if (fast) return this.module.block(null, [fast,
        this.rewriteLoop(expr, func, tail, false, reuseWindows, endIndex, sparse, align)]);
    }
    const shortPairs = target === "arm64" && engine === "v8";
    const shiftedX64 = process.env["AS_SIMD_BINARY_SHIFTED_STREAM"];
    if (this.speedBuild && align && header && grouped && !tail && body.length && target === "x64" &&
        (engine === "v8" || engine === "jsc") && (shiftedX64 === "stores" || shiftedX64 === "both-inputs")) {
      const phase = Number(process.env["AS_SIMD_BINARY_SHIFTED_PHASE"] ?? "1");
      if (Number.isInteger(phase) && phase >= 1 && phase <= 15) {
        const shifted = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
          loop.name + "-as-simd-shifted-binary", 4, "pairs",
          (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
          "paired-binary", undefined, 1024, { mode: shiftedX64, phase });
        if (shifted) return this.module.block(null, [shifted,
          this.rewriteLoop(expr, func, tail, grouped, reuseWindows, endIndex, sparse, false)]);
      }
    }
    const x64Preset = target === "x64" && (engine === "v8" || engine === "jsc" || engine === "wago");
    const alignedX64Stores = x64Preset && engine !== "wago" && this.speedBuild &&
      process.env["AS_SIMD_X64_ALIGNED_STORES"] !== "0";
    if (header && grouped && !tail && body.length && (shortPairs || x64Preset) &&
        groupOption === undefined && process.env["AS_SIMD_STREAM_PRESET"] !== "0" &&
        process.env["AS_SIMD_UNROLL_FACTOR"] === undefined &&
        process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined &&
        process.env["AS_SIMD_GROUP_CURSOR"] !== "1") {
      // Hoisted Ryzen PCM schedules lose throughput with split stores.
      // Keep them for aligned destinations and use the ordered loop otherwise.
      const copyAt = (store: number, offsets: Map<number, number>, index: number) =>
        new InductionOffsets(this.module, offsets, index).copy(store);
      const fast = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-stream-preset", shortPairs ? 4 : 8,
        shortPairs ? "pairs" : engine === "jsc" ? "loads-desc" : "tiles-desc", copyAt,
        shortPairs ? "paired-binary" : engine === "wago" ? "bitwise-pair" : "i16-pair",
        shortPairs ? 2048 : undefined, undefined, undefined, alignedX64Stores);
      if (fast) {
        const shifted = alignedX64Stores && align && shiftedX64 === undefined
          ? groupVectorStores(this.module, func, body, counterIndex, savedIndex,
            loop.name + "-as-simd-shifted-pcm-stores", 4, "pairs", copyAt,
            "i16-pair", undefined, 1024, { mode: "stores", phase: 1 })
          : 0;
        return this.module.block(null, [
          ...(shifted ? [shifted] : []), fast,
          this.rewriteLoop(expr, func, tail, false, reuseWindows, true, true, align),
        ]);
      }
      const foldWidth = shortPairs ? 4 : engine === "jsc" || engine === "wago" ? 8 : 0;
      if (foldWidth) {
        const folded = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
          loop.name + "-as-simd-grouped-stores", foldWidth, "fold-bitwise",
          copyAt, undefined, undefined, undefined, undefined, alignedX64Stores);
        if (folded) return this.module.block(null, [folded, this.rewriteLoop(expr, func, tail, false, reuseWindows, true, true, align)]);
      }
    }
    const group = groupOption ??
      (target === "arm64" && engine === "wago" ? "loadsAuto" :
        target === "x64" && (engine === "v8" || engine === "jsc") ? "bitwise" : undefined);
    const loadGroup = /^loads([248])(r?)$/.exec(group ?? "");
    const floatGroup = /^floatStages([248])$/.exec(group ?? "");
    const edgeGroup = /^floatEdges([248])$/.exec(group ?? "");
    const tileGroup = /^tiles([48])(r?)$/.exec(group ?? "");
    const pipelineGroup = /^pipeline([48])([rc]?)$/.exec(group ?? "");
    const pairGroup = /^pairs([48])(r|m)?$/.exec(group ?? "");
    const endGroup = /^end([48])(pr?|pipe)?$/.exec(group ?? "");
    const orderedGroup = /^ordered(4|8|16)$/.exec(group ?? "");
    const sparseGroup = /^sparse([48])$/.exec(group ?? "");
    const wordGroup = /^(mixed|gp)([248])$/.exec(group ?? "");
    const foldGroup = /^fold(4|8|16)(r|rend|pipe|tile)$/.exec(group ?? "");
    const kind = foldGroup ? (foldGroup[2] === "rend" ? "fold-end-index" :
      foldGroup[2] === "pipe" ? "fold-pipeline" : foldGroup[2] === "tile" ? "fold-tiled" : "fold-bitwise") :
      wordGroup ? wordGroup[1] === "mixed" ? "mixed" : "gp" :
      sparseGroup ? "sparse-update" :
      floatGroup ? "float-stages" :
      edgeGroup ? "float-edges" :
      orderedGroup ? "ordered" :
      endGroup ? (endGroup[2] === "pipe" ? "end-pipeline" :
        endGroup[2] === "pr" ? "end-pairs-desc" : endGroup[2] === "p" ? "end-pairs" : "end-index") :
      pairGroup ? pairGroup[2] === "m" ? "pairs-mixed" : pairGroup[2] === "r" ? "pairs-desc" : "pairs" :
      pipelineGroup ? pipelineGroup[2] === "r" ? "pipeline-desc" : pipelineGroup[2] === "c" ? "pipeline-compact" : "pipeline" :
      tileGroup ? tileGroup[2] ? "tiles-desc" : "tiles" :
      group === "loadsAuto" || loadGroup?.[2] ? "loads-desc" :
      loadGroup ? "loads" : group === "i16-pair" || group === "bitwise" ? group : "all";
    if (header && grouped && !tail && body.length && (kind !== "all" || group === "4" || group === "8")) {
      const width = group === "loadsAuto" ? "auto" : wordGroup ? Number(wordGroup[2]) :
        Number((foldGroup ?? tileGroup ?? loadGroup ?? floatGroup ?? edgeGroup ?? pairGroup ?? pipelineGroup ?? endGroup ??
          orderedGroup ?? sparseGroup)?.[1] ?? (group === "8" ? 8 : 4));
      // Eight pending two-word results can exhaust Wago's ARM64 GP registers.
      const scheduleWidth = kind === "gp" && width === 8 && target === "arm64" && engine === "wago" ? 4 : width;
      const fast = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-grouped-stores", scheduleWidth, kind,
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store));
      if (fast) return this.module.block(null, [fast, this.rewriteLoop(expr, func, tail, false, reuseWindows, true, true, align)]);
    }
    if (header && grouped && !tail && body.length && target === "arm64" && engine === "jsc" &&
        groupOption === undefined && process.env["AS_SIMD_ORDERED_STREAMS"] === "1" &&
        process.env["AS_SIMD_UNROLL_FACTOR"] === undefined &&
        process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined) {
      const fast = groupVectorStores(this.module, func, body, counterIndex, savedIndex,
        loop.name + "-as-simd-ordered-stream", 4, "ordered",
        (store, offsets, index) => new InductionOffsets(this.module, offsets, index).copy(store),
        "paired-binary", undefined, 4096);
      if (fast) return this.module.block(null, [fast, this.rewriteLoop(expr, func, tail, false, reuseWindows, endIndex, sparse, align)]);
    }
    const extremaMode = process.env["AS_SIMD_HORIZONTAL_EXTREMA"];
    const extremaPreset = target === "arm64" ? engine === "wago" ? (range ? 4 : 2) :
      (engine === "v8" || engine === "jsc") ? 4 : 0 : 0;
    const extremaWidth = extremaMode === undefined ? extremaPreset : Number(extremaMode);
    if ([1, 2, 4].includes(extremaWidth) && !tail && this.speedBuild) {
      const extrema = deferHorizontalExtrema(this.module, func,
        lanes => this.rewriteLoop(expr, func, true, false, false, false, false, false, lanes),
        guard.ifTrue, guard.condition, body, counterIndex, savedIndex, extremaWidth);
      if (extrema) return extrema;
    }
    if (process.env["AS_SIMD_HORIZONTAL_SUM"] !== "0") {
      const mixedSum = process.env["AS_SIMD_MIXED_BYTE_SUM"];
      const reduced = deferHorizontalSum(this.module, func,
        batch => process.env["AS_SIMD_SUM_UNROLL"] !== "0"
          ? this.rewriteLoop(expr, func, tail, true, true, true, true, true, undefined, batch) : expr,
        guard.ifTrue, guard.condition, body, counterIndex, savedIndex,
        this.speedBuild && (mixedSum === "early" || mixedSum === "batch" ? mixedSum : mixedSum === "1" ? "late" :
          mixedSum === undefined && target === "arm64" && engine === "jsc" && "auto"));
      if (reduced) return reduced;
    }
    if (header && process.env["AS_SIMD_WORD_PERMUTATIONS"] !== "0") {
      const fast = widenWordPermutation(this.module, func, body, counterIndex, savedIndex, loop.name);
      if (fast) return this.module.block(null, [fast, expr]);
    }
    // A guard such as pos + 16 <= len compares the wrapped sum. Use
    // that same value in the distance proof, including on signed wrap.
    const window = range && node<b.BinaryInfo>(range.left, b.BinaryId);
    const batchCounts = process.env["AS_SIMD_BATCH_COUNTS"] !== "0";
    const windowed =
      window?.op === b.AddInt32 &&
      !!node<b.ConstInfo>(window.right, b.ConstId) &&
      (simdTarget() === "x64" || batchCounts) &&
      process.env["AS_SIMD_WINDOW_LOOPS"] !== "0";
    const budget = {
      nodes: 128,
      packed: false,
      vectorOps: 0,
      loads: 0,
      indexed: false,
      windowed,
      stores: 0,
      saturatingDifference: false,
      writes: new Map<number, number>(),
    };
    if (
      !body.every((x) => canCopy(x, counterIndex, savedIndex, budget)) ||
      !budget.packed
    )
      return expr;

    const streamOption = process.env["AS_SIMD_PORTABLE_STREAMS"];
    const cursorOption = process.env["AS_SIMD_COMPACT_CURSOR"];
    const multiStream = !range && budget.stores === 1 && budget.loads >= 2 &&
      budget.loads <= 3 && b.getExpressionId(body[0]) === b.StoreId;
    const wagoArm64Streams = multiStream && simdTarget() === "arm64" &&
      process.env["AS_SIMD_ENGINE"] === "wago" && streamOption !== "0" && cursorOption !== "1";
    const groupedStreams = streamOption === "1" ||
      (streamOption !== "0" && process.env["AS_SIMD_ENGINE"] === "jsc" &&
        cursorOption !== "1") || wagoArm64Streams;
    const tuneMixedSeeds = target === "arm64" || target === "x64" &&
      (engine === "jsc" || process.env["AS_SIMD_MIXED_WORD_SEED"] === "1");
    const canMixTwoInputs = tuneMixedSeeds &&
      multiStream && budget.loads === 2 && budget.vectorOps >= 8 &&
      process.env["AS_SIMD_MIXED_LANES"] !== "0" &&
      process.env["AS_SIMD_PORTABLE_MIXED"] !== "0";
    const twoInputSetting = process.env["AS_SIMD_MIXED_TWO_LOADS"];
    const automaticMix = canMixTwoInputs && this.speedBuild && header && grouped && !tail &&
      body.length === 4 && (engine === "v8" || engine === "jsc" || engine === "wago") &&
      twoInputSetting === undefined && groupOption === undefined && cursorOption === undefined &&
      process.env["AS_SIMD_RELATIVE_POINTERS"] !== "1" &&
      process.env["AS_SIMD_UNROLL_FACTOR"] === undefined &&
      process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined &&
      process.env["AS_SIMD_MIXED_WORD_MODE"] === undefined &&
      process.env["AS_SIMD_MIXED_WORD_MEMORY"] === undefined &&
      process.env["AS_SIMD_MIXED_WORD_INPUTS"] === undefined &&
      process.env["AS_SIMD_ARM_SCHEDULE"] === undefined
      ? mixedLaneStore(this.module, func, body[0], true, true)
      : undefined;
    const armMixedPair = target === "arm64" && canMixTwoInputs &&
      (twoInputSetting === "1" || automaticMix !== undefined);
    const compact =
      simdTarget() !== "x64" &&
      budget.stores > 0 &&
      budget.loads >= 2 &&
      !armMixedPair &&
      !(groupedStreams && multiStream);
    const largeBinaryCursor = compact && multiStream && budget.loads === 2 && budget.vectorOps === 1 &&
      target === "arm64" && engine === "v8" && cursorOption === "large-binary";
    const compactCursor = cursorOption === "1" || (cursorOption !== "0" &&
      simdTarget() === "arm64" && process.env["AS_SIMD_ENGINE"] === "jsc") || largeBinaryCursor;
    if (compact && !compactCursor) {
      if (header && process.env["AS_SIMD_COMPACT_BACKEDGE"] === "1") {
        const m = this.module;
        const update = header.children[0];
        return m.block(null, [
          m.copyExpression(update),
          m.if(m.copyExpression(guard.condition), m.loop(loop.name, m.block(null, [
            ...body, update, m.br(loop.name, guard.condition),
          ]))),
        ]);
      }
      return expr;
    }
    // On Ryzen/V8 a compact load, saturated difference and saturated sum
    // loop beat four-way unrolling. JavaScriptCore favored the larger loop.
    if (budget.saturatingDifference && budget.loads === 1 && budget.stores === 1 &&
        simdTarget() === "x64" && process.env["AS_SIMD_ENGINE"] !== "jsc" &&
        process.env["AS_SIMD_UNROLL_FACTOR"] === undefined &&
        process.env["AS_SIMD_STREAM_FACTOR"] === undefined) return expr;
    const wagoWidth = process.env["AS_SIMD_WAGO_WIDE_STREAMS"] ?? "1";
    const wagoStream = simdTarget() === "x64" && process.env["AS_SIMD_ENGINE"] === "wago" &&
      (wagoWidth === "1" || wagoWidth === "unguarded") && header &&
      budget.loads === 2 && budget.stores === 1;
    const firstStore = wagoStream && node<b.StoreInfo>(body[0], b.StoreId);
    const streamOp = firstStore && node<b.BinaryInfo>(firstStore.value, b.BinaryId);
    const wagoWideStream = !!firstStore && firstStore.bytes === 16 && !!streamOp &&
      (streamOp.op === b.AddSatSVecI16x8 || streamOp.op === b.AvgrUVecI8x16) &&
      b.getExpressionId(streamOp.left) === b.LoadId && b.getExpressionId(streamOp.right) === b.LoadId;
    const unaryStream = budget.loads === 1 && budget.stores === 1;
    const unaryStore = unaryStream && header && node<b.StoreInfo>(body[0], b.StoreId);
    const unaryValue = unaryStore && b.getExpressionId(unaryStore.value);
    const wagoArm64Unary = simdTarget() === "arm64" && process.env["AS_SIMD_ENGINE"] === "wago" &&
      (unaryValue === b.UnaryId || unaryValue === b.BinaryId);
    // The measured cutoff covers light buffer maps. Keep mixed schedules
    // and unrolling for loops with longer vector arithmetic chains.
    const adaptiveStreamPreset = target === "arm64" && engine === "v8" && budget.vectorOps <= 1 ? "adaptive" : undefined;
    const requestedStreamFactor = unaryStream ? (process.env["AS_SIMD_STREAM_FACTOR"] ?? adaptiveStreamPreset) :
      simdTarget() === "x64" && budget.stores === 1 && budget.loads >= 2
        ? process.env["AS_SIMD_MULTI_STREAM_FACTOR"] : undefined;
    const adaptiveUnary = unaryStream && requestedStreamFactor === "adaptive" && !tail && !range &&
      process.env["AS_SIMD_UNROLL_FACTOR"] === undefined;
    const streamFactor = Number((adaptiveUnary ? undefined : requestedStreamFactor) ??
      (wagoWideStream ? 16 : wagoArm64Streams || wagoArm64Unary ? 8 : 4));
    const requested = Number(
      tail ? 4 : (process.env["AS_SIMD_UNROLL_FACTOR"] ?? streamFactor),
    );
    const compactUnary = unaryStream && requested === 1;
    const gateWideStream = !tail && wagoWideStream && wagoWidth !== "unguarded" &&
      process.env["AS_SIMD_UNROLL_FACTOR"] === undefined && process.env["AS_SIMD_MULTI_STREAM_FACTOR"] === undefined;
    const factor = [2, 4, 8, 16].includes(requested) ? requested : 4;
    const m = this.module;
    const getCount = () => m.local.get(counterIndex, b.i32);
    let enough = () => m.i32.ge_u(getCount(), m.i32.const(factor));
    const label = loop.name + (tail ? "-as-simd-tail" : "-as-simd-bulk");
    const copies = [];
    const strides = new Map<number, number>();
    while (body.length) {
      const set = node<b.LocalSetInfo>(body[body.length - 1], b.LocalSetId);
      if (!set || budget.writes.get(set.index) !== 1) break;
      const add = node<b.BinaryInfo>(set.value, b.BinaryId);
      if (
        add?.op !== b.AddInt32 ||
        node<b.LocalGetInfo>(add.left, b.LocalGetId)?.index !== set.index
      )
        break;
      const step = node<b.ConstInfo>(add.right, b.ConstId)?.value;
      if (typeof step !== "number") break;
      strides.set(set.index, step);
      body.pop();
    }
    let batchedCounts = 0;
    if (header && grouped && !tail && batchCounts && this.wideLaneCounts && !budget.stores) {
      const fast = batchWideLaneCounts(m, func, body, counterIndex, strides, label + "-wide-lane-count",
        (value, i) => new InductionOffsets(m, strides, i).copy(value), this.wideLaneCounts);
      if (fast) return m.block(null, [fast, expr]);
    }
    const jsEngine = engine === "v8" || engine === "jsc";
    // Four-way batching pays for its extra setup on cheap single-load masks.
    // More expensive byte predicates regressed on Wago when batched by default.
    const countPreset = target === "arm64" && (engine === "wago" || jsEngine) ? (engine === "wago" ? 8 : 4)
      : target === "x64" && jsEngine ? "simple"
      : this.speedBuild && target === "x64" && engine === undefined &&
        budget.loads === 1 && budget.stores === 0 && budget.vectorOps <= 2 ? "simple"
      : this.speedBuild && neutralScannerBatchProfile() ? 8 : 0;
    const countMode = process.env["AS_SIMD_BATCH_SINGLE"] ?? countPreset;
    const countSchedule = countMode === "simple" || countMode === "compare" ? countMode : "any";
    const countWidth = countSchedule === "any" ? Number(countMode) : 4;
    const affine = process.env["AS_SIMD_BATCH_AFFINE"];
    const armAffine = target === "arm64" && (jsEngine || engine === "wago");
    const x64Halfwords = affine === undefined && target === "x64" && header &&
      (engine === "v8" || engine === "wago");
    const affinePreset = armAffine || x64Halfwords;
    const affineWidth = Number(affine ?? (affinePreset ? 4 : 0));
    const wideAffine = (process.env["AS_SIMD_BATCH_AFFINE_LANES"] ??
      (affine === undefined && affinePreset ? "16" : "8")) === "16";
    const canBatchAffine = !tail && batchCounts && [2, 4, 8].includes(affineWidth) &&
      strides.size === 1 && budget.loads >= 1 && budget.loads <= 2 && !budget.stores;
    if (header && !tail && batchCounts && [2, 4, 8].includes(countWidth) &&
        strides.size === 1 && budget.loads === 1 && !budget.stores) {
      const [cursor, step] = strides.entries().next().value!;
      if (step === 16) {
        batchedCounts = batchMaskCounts(m, func, body, cursor, label + "-lane-count",
          () => m.i32.ge_u(getCount(), m.i32.const(128)),
          (value, i) => new InductionOffsets(m, strides, i).copy(value),
          { counter: counterIndex, width: countWidth, schedule: countSchedule });
      }
    }
    if (!batchedCounts && header && canBatchAffine) {
      const [cursor, step] = strides.entries().next().value!;
      if (step === 16 || (step === 32 && !x64Halfwords)) {
        batchedCounts = batchMaskCounts(m, func, body, cursor, label + "-affine-count",
          () => m.i32.ge_u(getCount(), m.i32.const(affineBatchSize)),
          (value, i) => new InductionOffsets(m, strides, i).copy(value),
          { counter: counterIndex, width: affineWidth, schedule: "any", affineStep: step, wide: wideAffine,
            halfwordSelection: x64Halfwords ? engine === "wago" ? "single" : "any" : undefined });
      }
    }
    const groupedCursor = !range && simdTarget() === "x64" && budget.loads >= 2 &&
      budget.stores === 1 && factor === 4 && process.env["AS_SIMD_GROUP_CURSOR"] === "1";
    if (compact || groupedCursor) {
      const store = body.length === 1 && node<b.StoreInfo>(body[0], b.StoreId);
      const dst = store ? node<b.LocalGetInfo>(store.ptr, b.LocalGetId)?.index : undefined;
      if (header && dst !== undefined && strides.has(dst) && strides.size >= 2 &&
          [...strides.values()].every(step => step === 16)) {
        return pointerTerminatedLoop(m, func, expr, body[0], strides, {
          dst, counterIndex, savedIndex, groupedCursor: groupedCursor || largeBinaryCursor,
          // Preserve the small-buffer schedule and group four vectors
          // when the input spans more than 256 KiB.
          minimumBlocks: largeBinaryCursor ? 16385 : undefined,
        });
      }
      if (compact) return expr;
    }
    const initializers: number[] = [];
    let backedge: (() => number) | undefined;
    if (range) {
      const { left, right, op } = range;
      const induction = node<b.LocalGetInfo>(
        windowed ? window.left : left,
        b.LocalGetId,
      );
      const bound = node<b.LocalGetInfo>(right, b.LocalGetId);
      if (
        !induction ||
        (bound
          ? budget.writes.has(bound.index)
          : !node<b.ConstInfo>(right, b.ConstId))
      )
        return expr;
      const step = strides.get(induction.index);
      if (!step || step < 0 || step > Math.floor(0x7fffffff / factor))
        return expr;
      const inclusive = op === b.LeSInt32 || op === b.LeUInt32;
      // Once start <= end, the unsigned distance is exact even when the
      // signed interval crosses zero. Adding a lookahead to start could wrap.
      const distance = () =>
        m.i32.sub(m.copyExpression(right), m.copyExpression(left));
      const lookahead = (factor - 1) * step;
      enough = () => {
        return m.i32.and(
          m.copyExpression(guard.condition),
          inclusive
            ? m.i32.ge_u(distance(), m.i32.const(lookahead))
            : m.i32.gt_u(distance(), m.i32.const(lookahead)),
        );
      };
      if (windowed && inclusive && step === 16 && strides.size === 1 &&
          budget.loads === 1 && !budget.stores && batchCounts) {
        batchedCounts = batchMaskCounts(m, func, body, induction.index, label + "-counts",
          () => m.i32.and(m.copyExpression(guard.condition), m.i32.ge_u(distance(), m.i32.const(127 * step))),
          (x, i) => new InductionOffsets(m, strides, i).copy(x));
      }
      if (!batchedCounts && canBatchAffine && (step === 16 || step === 32)) {
        const affineLookahead = (affineBatchSize - 1) * step;
        batchedCounts = batchMaskCounts(m, func, body, induction.index, label + "-affine-count",
          () => m.i32.and(m.copyExpression(guard.condition), inclusive
            ? m.i32.ge_u(distance(), m.i32.const(affineLookahead))
            : m.i32.gt_u(distance(), m.i32.const(affineLookahead))),
          (x, i) => new InductionOffsets(m, strides, i).copy(x),
          { width: affineWidth, schedule: "any", affineStep: step, wide: wideAffine });
      }
      if (windowed && simdTarget() !== "x64")
        return batchedCounts ? m.block(null, [batchedCounts, expr]) : expr;
      const groupBytes = factor * step;
      if (
        windowed &&
        (groupBytes & (groupBytes - 1)) === 0 &&
        process.env["AS_SIMD_WINDOW_SENTINEL"] !== "0"
      ) {
        const raw = b as unknown as {
          _BinaryenFunctionAddVar(func: number, type: number): number;
        };
        const stop = raw._BinaryenFunctionAddVar(func, b.i32);
        const remaining = m.i32.sub(
          distance(),
          m.i32.const(lookahead + (inclusive ? 0 : 1)),
        );
        const additional = m.i32.and(remaining, m.i32.const(-groupBytes));
        const pos = () => m.local.get(induction.index, b.i32);
        // The entry guard proves one full group fits. Round the remaining
        // distance down to whole groups and compare the wrapped cursor to stop.
        initializers.push(
          m.local.set(
            stop,
            m.i32.add(pos(), m.i32.add(m.i32.const(groupBytes), additional)),
          ),
        );
        backedge = () => m.i32.ne(pos(), m.local.get(stop, b.i32));
      }
    }
    const bulk =
      process.env["AS_SIMD_BULK_MEMORY"] !== "0"
        ? bulkVectorMemory(m, body, strides, counterIndex, expr, range, false,
          { func: patternFunc, saved: savedIndex, repeatFunc, vectorSchedule })
        : undefined;
    if (bulk?.replacesLoop) return bulk.expression;
    if (compactUnary) return bulk ? m.block(null, [bulk.expression, expr]) : expr;
    let template = body;
    if (
      budget.indexed &&
      strides.size &&
      simdTarget() === "x64" &&
      process.env["AS_SIMD_STREAM_CURSORS"] !== "0"
    ) {
      const cursors = new StreamCursors(m, func, strides, budget.writes);
      template = body.map((expr) => cursors.copy(expr));
      for (const [local, step] of cursors.steps) strides.set(local, step);
      initializers.push(...cursors.initializers);
    }
    const restorePointers: number[] = [];
    if (process.env["AS_SIMD_RELATIVE_POINTERS"] === "1" && !range &&
        budget.loads >= 2 && body.length === 1 && strides.size >= 2 &&
        [...strides.values()].every(step => step === 16)) {
      const store = node<b.StoreInfo>(body[0], b.StoreId);
      const anchor = store && node<b.LocalGetInfo>(store.ptr, b.LocalGetId)?.index;
      if (anchor !== undefined && strides.has(anchor)) {
        const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };
        const deltas = new Map<number, number>();
        const ptr = (index: number) => m.local.get(index, b.i32);
        for (const index of strides.keys()) {
          if (index === anchor) continue;
          const delta = raw._BinaryenFunctionAddVar(func, b.i32);
          deltas.set(index, delta);
          initializers.push(m.local.set(delta, m.i32.sub(ptr(index), ptr(anchor))));
          restorePointers.push(m.local.set(index, m.i32.add(ptr(anchor), ptr(delta))));
          strides.delete(index);
        }
        const relative = new RelativePointers(m, anchor, deltas);
        template = body.map(expr => relative.copy(expr));
      }
    }
    const lookup =
      template.length === 1 &&
      process.env["AS_SIMD_ENGINE"] === "jsc" &&
      simdTarget() === "x64" &&
      process.env["AS_SIMD_NIBBLE_TABLES"] !== "0"
        ? nibbleTableStore(m, func, template[0])
        : 0;
    if (lookup) template = [lookup];
    const portableMix = (!target || target === "portable" || target === "arm64") && process.env["AS_SIMD_PORTABLE_MIXED"] !== "0";
    const mixed = automaticMix ?? (
      template.length === 1 &&
      factor >= 4 &&
      !tail &&
      (target === "x64" || portableMix) &&
      process.env["AS_SIMD_MIXED_LANES"] !== "0"
        ? mixedLaneStore(m, func, template[0])
        : undefined);
    // A full block contributes at most 4080 to the final horizontal sum.
    // Up to 16 blocks fit in the 16-bit result, and each lane fits too.
    const batch = packedSum && factor <= 16 && !mixed && template.includes(packedSum.statement) ? packedSum : undefined;
    const packedAcc = batch ? (b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number })
      ._BinaryenFunctionAddVar(func, b.i64) : undefined;
    for (let i = 0; i < factor; i++) {
      const offsets = new InductionOffsets(m, strides, i, banks);
      for (const x of mixed && i % mixed.period === 0 ? [mixed.body] : template) {
        if (batch && x === batch.statement) {
          copies.push(offsets.copy(batch.effects));
          const packed = offsets.copy(batch.packed);
          copies.push(m.local.set(packedAcc!, i ? m.i64.add(m.local.get(packedAcc!, b.i64), packed) : packed));
        } else copies.push(offsets.copy(x));
      }
    }
    if (batch) copies.push(m.local.set(batch.sum, m.i32.add(m.local.get(batch.sum, b.i32),
      sumPackedByteLanes(m, m.local.get(packedAcc!, b.i64)))));
    for (const [index, stride] of strides)
      copies.push(
        m.local.set(
          index,
          m.i32.add(m.local.get(index, b.i32), m.i32.const(stride * factor)),
        ),
      );
    const cleanup: number[] = restorePointers;
    const store = body.length === 1 ? node<b.StoreInfo>(body[0], b.StoreId) : undefined;
    const sentinel = process.env["AS_SIMD_STORE_SENTINEL"];
    const useEndCursor = sentinel === "unary" ? unaryStream : sentinel === "1" && budget.loads >= 2;
    const endCursor = !range && store?.bytes === 16 && useEndCursor
      ? node<b.LocalGetInfo>(store.ptr, b.LocalGetId) : undefined;
    if (endCursor && strides.get(endCursor.index) === 16) {
      // Reserve the post-decrement temporary for the end cursor. Fewer than
      // 2^28 blocks ensures that the grouped loop cannot traverse memory32
      // more than once, so a wrapped end pointer still has one first match.
      const cursor = () => m.local.get(endCursor.index, b.i32);
      enough = () => m.i32.and(m.i32.ge_u(getCount(), m.i32.const(factor)),
        m.i32.lt_u(getCount(), m.i32.const(1 << 28)));
      initializers.push(
        m.local.set(savedIndex, m.i32.add(cursor(),
          m.i32.shl(m.i32.and(getCount(), m.i32.const(-factor)), m.i32.const(4)))),
        m.local.set(counterIndex, m.i32.and(getCount(), m.i32.const(factor - 1))),
      );
      copies.push(m.br(label, m.i32.ne(cursor(), m.local.get(savedIndex, b.i32))));
    } else if (!range && process.env["AS_SIMD_COUNT_GROUPS"] === "1") {
      // savedIndex is only used by the original post-decrement header.
      // Reserve the tail there so the hot backedge can branch on --groups.
      initializers.push(
        m.local.set(savedIndex, m.i32.and(getCount(), m.i32.const(factor - 1))),
        m.local.set(
          counterIndex,
          m.i32.shr_u(getCount(), m.i32.const(Math.log2(factor))),
        ),
      );
      copies.push(
        m.br(
          label,
          m.local.tee(
            counterIndex,
            m.i32.sub(getCount(), m.i32.const(1)),
            b.i32,
          ),
        ),
      );
      cleanup.push(m.local.set(counterIndex, m.local.get(savedIndex, b.i32)));
    } else {
      if (!range)
        copies.push(
          m.local.set(counterIndex, m.i32.sub(getCount(), m.i32.const(factor))),
        );
      copies.push(m.br(label, backedge ? backedge() : enough()));
    }
    // Execute the original header on exit, including its final post-decrement.
    const unrolled = m.loop(label, m.block(null, copies));
    const remainder =
      !range &&
      factor > 4 &&
      (wagoWideStream || (budget.loads === 1 &&
        budget.stores === 1 &&
        process.env["AS_SIMD_STREAM_TAIL"] === "1"))
        ? this.rewriteLoop(expr, func, true)
        : expr;
    const capUnary = adaptiveUnary && strides.size > 0 && [...strides.values()].every(step => step === 16);
    let enter = gateWideStream ? m.i32.and(enough(), m.i32.ge_u(getCount(), m.i32.const(256))) :
      capUnary ? m.i32.and(enough(), m.i32.le_u(getCount(), m.i32.const(16384))) : enough();
    if (strides.size && (budget.loads || budget.stores) && m.hasMemory() &&
        !(m.getFeatures() & b.Features.MultiMemory)) {
      const memory = m.getMemoryInfo();
      if (!memory.is64 && (memory.max === undefined || memory.max >= 65536)) {
        // Later passes can turn a copied cursor add into a memory offset.
        // At 4 GiB this can trap where the original loop wraps to zero.
        // A shared memory could grow to that size during the loop.
        enter = memory.shared ? m.i32.const(0) :
          m.i32.and(enter, m.i32.lt_u(m.memory.size(), m.i32.const(65536)));
      }
    }
    return m.block(null, [
      ...(batchedCounts ? [batchedCounts] : []),
      ...(bulk ? [bulk.expression] : []),
      m.if(
        enter,
        initializers.length
          ? m.block(null, [...initializers, unrolled, ...cleanup])
          : unrolled,
      ),
      remainder,
    ]);
  }
}
