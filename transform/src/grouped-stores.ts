import b from "assemblyscript/binaryen";
import { immutableConstantInput, integerSplat } from "./integer-splat.js";
import { binary, constant, local } from "./byte-loop.js";
import { mixedLaneStore, splitSharedSeed } from "./mixed-lanes.js";
import { shiftLaneStream, type ShiftedLaneStream } from "./shifted-lane-stream.js";
import { ExpressionRewriter } from "./visitor.js";
import { wideStreamStore } from "./wide-intrinsics.js";
import { simdTarget } from "./target.js";

const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
  _BinaryenStoreSetValue(expr: number, value: number): void;
  _BinaryenBinary(module: number, op: number, left: number, right: number): number;
};

export class HoistVectorLoads extends ExpressionRewriter {
  readonly loads: number[] = [];
  readonly roots: number[] = [];

  constructor(module: b.Module, private readonly func: number, private readonly stage?: (op: number) => boolean,
    private readonly inputSlots?: readonly number[], private readonly firstOnly = false) {
    super(module);
  }

  schedule(expr: number): number {
    return this.visit(expr);
  }

  protected rewrite(expr: number): number {
    const node = b.getExpressionInfo(expr);
    if (this.firstOnly && node.id === b.LoadId && this.loads.length) return expr;
    const schedule = node.id === b.LoadId && node.type === b.v128 ? this.loads :
      node.id === b.UnaryId && this.stage?.((node as b.UnaryInfo).op) ? this.roots : undefined;
    if (!schedule) return expr;
    const local = (node.id === b.LoadId ? this.inputSlots?.[this.loads.length] : undefined) ??
      raw._BinaryenFunctionAddVar(this.func, b.v128);
    schedule.push(this.module.local.set(local, expr));
    return this.module.local.get(local, b.v128);
  }
}

function isSquareRoot(op: number): boolean {
  return op === b.SqrtVecF32x4 || op === b.SqrtVecF64x2;
}

function isEdgeRounding(op: number): boolean {
  return op === b.CeilVecF32x4 || op === b.FloorVecF32x4 || op === b.CeilVecF64x2 || op === b.FloorVecF64x2;
}

const integerSplats = new Set([b.SplatVecI8x16, b.SplatVecI16x8, b.SplatVecI32x4, b.SplatVecI64x2]);

function vectorSet(expr: number): b.LocalSetInfo | undefined {
  const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
  return set.id === b.LocalSetId && b.getExpressionType(set.value) === b.v128 ? set : undefined;
}

function maskedBlend(expr: number, exact: boolean, locals: readonly number[]): boolean {
  const select = b.getExpressionInfo(expr) as b.SIMDTernaryInfo;
  if (select.id !== b.SIMDTernaryId || select.op !== b.BitselectVec128 || localIndex(select.b) === undefined) return false;
  const mapped = (expr: number): number => {
    if (!exact) return expr;
    const tee = vectorSet(expr);
    if (tee?.isTee) return tee.value;
    const read = localIndex(expr);
    for (let i = locals.length - 1; read !== undefined && i >= 0; --i) {
      const set = vectorSet(locals[i]);
      if (set?.index === read) return set.value;
    }
    return expr;
  };
  const luma = binary(select.a, b.AddSatUVecI8x16);
  if (luma) return !!binary(mapped(luma.left), b.AvgrUVecI8x16) && !!binary(select.c, b.GtUVecI8x16);
  const pcm = binary(select.a, b.MinSVecI16x8);
  return !!pcm && !!binary(mapped(pcm.left), b.AddSatSVecI16x8) && !!binary(select.c, b.GtSVecI16x8);
}

class EndIndexedAddresses extends ExpressionRewriter {
  constructor(
    module: b.Module,
    private readonly cursors: ReadonlyMap<number, number>,
    private readonly position: number,
  ) {
    super(module);
  }

  rewriteStore(store: number): number {
    return this.visit(store);
  }

  protected rewrite(expr: number): number {
    const index = localIndex(expr);
    if (index === undefined || !this.cursors.has(index)) return expr;
    const m = this.module;
    return m.i32.add(expr, m.local.get(this.position, b.i32));
  }
}

class StreamOffsets extends ExpressionRewriter {
  constructor(module: b.Module, private readonly displacement: number) {
    super(module);
  }

  copy(store: number): number {
    return this.visit(this.module.copyExpression(store));
  }

  protected rewrite(expr: number): number {
    const access = b.getExpressionInfo(expr);
    if (access.id === b.LoadId) {
      const load = access as b.LoadInfo;
      return this.module.v128.load((load.offset >>> 0) + this.displacement, load.align, load.ptr);
    }
    if (access.id === b.StoreId) {
      const store = access as b.StoreInfo;
      return this.module.v128.store(store.offset + this.displacement, store.align, store.ptr, store.value);
    }
    return expr;
  }
}

/** Calculate several independent vectors before placing any of their stores. */
export function groupVectorStores(
  m: b.Module,
  func: number,
  body: number[],
  count: number,
  savedCount: number,
  label: string,
  factor: number | "auto",
  kind: "all" | "ordered" | "ordered-bitwise" | "ordered-relative" | "ordered-cursor" | "ordered-cursor-relative" |
    "i16-pair" | "bitwise" | "loads" | "loads-desc" | "bitwise-loads-desc" |
    "tiles" | "tiles-desc" | "pipeline" | "pipeline-desc" | "pipeline-compact" | "float-stages" | "float-edges" |
    "pairs" | "pairs-desc" | "pairs-mixed" | "mixed" | "gp" | "interleaved-words" | "locals" | "locals-desc" | "locals-end-desc" |
    "end-index" | "end-pairs" | "end-pairs-desc" | "end-tiles-desc" | "end-pipeline" | "end-result-pipeline" |
    "end-late-loads" | "end-quad-loads" |
    "disjoint-tiles" | "reverse-tiles" | "wide32" | "wide64" |
    "fold-bitwise" | "fold-end-index" | "fold-pipeline" | "fold-end-pipeline" | "fold-tiled" |
    "sparse-update" | "adaptive-sparse" | "resumable-sparse" | "neutral-pcm" | "neutral-update" | "fixed-point",
  copyAt: (
    expression: number,
    offsets: Map<number, number>,
    index: number,
  ) => number,
  selection?: "i16-pair" | "bitwise-pair" | "paired-binary" | "cursor-parity" | "forward-overlap" | "single-input" | "f32-root" | "f64-edges" | "rotate-mixer" |
    "average-control" | "average2" | "average4" | "masked-blend" | "masked-exact-blend" |
    "i64-product-gp" | "i64-product-mixed" | "i64-product-auto" |
    "seed-serial" | "seed-vector" | "seed-ahead" | "seed-words" | "masked-mixer-vector" | "masked-mixer-words" | "masked-mixer-control" |
    "masked-mixer-all-vector" | "masked-mixer-all-words" | "masked-mixer-split" | "masked-mixer-parallel" | "masked-mixer-split-parallel",
  maxBlocks?: number,
  minBlocksOverride?: number,
  shiftedStream?: ShiftedLaneStream,
  alignedStore = false,
): number {
  if (
    !m.hasMemory() ||
    m.getMemoryInfo().shared ||
    m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes)
  )
    return 0;
  const localEndIndex = kind === "locals-end-desc";
  const stageLocals = localEndIndex || kind === "locals" || kind === "locals-desc";
  let storeIndex = 0;
  if (stageLocals) {
    while (storeIndex < body.length && vectorSet(body[storeIndex])) ++storeIndex;
    if (storeIndex === body.length || storeIndex > 6) return 0;
  }
  const store = b.getExpressionInfo(body[storeIndex]) as b.StoreInfo;
  if (
    store.id !== b.StoreId ||
    store.bytes !== 16 ||
    store.isAtomic ||
    store.offset !== 0 ||
    b.getExpressionType(store.value) !== b.v128
  )
    return 0;
  const exactBlend = selection === "masked-exact-blend";
  const wideBytes = kind === "wide32" ? 32 : kind === "wide64" ? 64 : undefined;
  const wideStore = wideBytes && wideStreamStore(m, store, wideBytes);
  if (wideBytes && !wideStore) return 0;
  const masked = exactBlend || selection === "masked-blend";
  const locals = body.slice(0, storeIndex);
  if (masked && !maskedBlend(store.value, exactBlend, locals)) return 0;
  const overlapOnly = selection === "forward-overlap";
  const overlapXor = overlapOnly && bitwiseLoads(store.value, true) === 3;
  if (kind === "i16-pair" || selection === "i16-pair" || selection === "paired-binary" || overlapOnly && !overlapXor) {
    const value = b.getExpressionInfo(store.value) as b.BinaryInfo;
    const supported = [b.SubVecI16x8];
    // The overlap dispatch slowed the small disjoint saturating-add loop.
    if (!overlapOnly) supported.push(b.AddSatSVecI16x8);
    if (selection === "paired-binary" || overlapOnly) supported.push(b.AvgrUVecI8x16, b.AndNotVec128);
    if (
      value.id !== b.BinaryId ||
      !supported.includes(value.op) ||
      b.getExpressionId(value.left) !== b.LoadId ||
      b.getExpressionId(value.right) !== b.LoadId
    )
      return 0;
  }
  const pairMixed = kind === "pairs-mixed";
  const foldPipeline = kind === "fold-pipeline" || kind === "fold-end-pipeline";
  const foldTiled = kind === "fold-tiled";
  const foldBitwise = kind === "fold-bitwise" || kind === "fold-end-index" || foldPipeline || foldTiled;
  const wordGroup = kind === "mixed" || kind === "gp" || pairMixed;
  if (wordGroup) {
    const inputs = bitwiseLoads(store.value);
    if (inputs < 2 || inputs > 3) return 0;
  } else if ((kind === "bitwise" || foldBitwise) && bitwiseLoads(store.value) !== 3) return 0;
  else if ((kind === "bitwise-loads-desc" || selection === "bitwise-pair") && bitwiseLoads(store.value) !== 2) return 0;
  const strides = new Map<number, number>();
  for (const expr of body.slice(storeIndex + 1)) {
    const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
    if (
      set.id !== b.LocalSetId ||
      set.isTee ||
      set.index === count ||
      set.index === savedCount ||
      strides.has(set.index)
    )
      return 0;
    const add = b.getExpressionInfo(set.value) as b.BinaryInfo;
    if (
      add.id !== b.BinaryId ||
      add.op !== b.AddInt32 ||
      localIndex(add.left) !== set.index
    )
      return 0;
    const step = b.getExpressionInfo(add.right) as b.ConstInfo;
    if (step.id !== b.ConstId || step.value !== 16) return 0;
    strides.set(set.index, 16);
  }
  const dst = localIndex(store.ptr);
  if (dst === undefined || !strides.has(dst)) return 0;
  const averagePeriod = selection === "average4" ? 4 : selection === "average2" || selection === "average-control" ? 2 : undefined;
  const product = selection === "i64-product-gp" ? "gp" : selection === "i64-product-mixed" ? "mixed" :
    selection === "i64-product-auto" ? "auto" : undefined;
  const seedPipeline = selection === "seed-words" ? "words" :
    selection === "seed-serial" || selection === "seed-vector" || selection === "seed-ahead" ? "mixed" : undefined;
  const allMaskedGp = selection === "masked-mixer-all-vector" || selection === "masked-mixer-all-words";
  const splitMaskedStores = selection === "masked-mixer-split" || selection === "masked-mixer-split-parallel";
  const parallelMask = selection === "masked-mixer-parallel" || selection === "masked-mixer-split-parallel";
  const maskedSeed = selection === "masked-mixer-vector" || selection === "masked-mixer-control" ||
    selection === "masked-mixer-all-vector" ? "vector" :
    selection === "masked-mixer-words" || selection === "masked-mixer-all-words" || splitMaskedStores || parallelMask ? "words" : undefined;
  const words = kind === "interleaved-words"
    ? mixedLaneStore(m, func, body[0], true, !!seedPipeline, selection === "rotate-mixer", averagePeriod, product,
      seedPipeline, maskedSeed ? {
        mode: maskedSeed,
        tunedInputs: process.env["AS_SIMD_MASKED_MIXER"] === undefined ? body.length - 2 : undefined,
        allGp: allMaskedGp,
        splitStores: splitMaskedStores,
        parallelMask,
      } : undefined)
    : undefined;
  const interleaveInputs = words?.interleaveInputs;
  if (kind === "interleaved-words" && (!words || !interleaveInputs || interleaveInputs.some(input => !strides.has(input)) ||
      factor === "auto" || factor % words.period !== 0)) return 0;
  const interleave = selection === "average-control" || selection === "masked-mixer-control" ? undefined : words;
  const neutralUpdate = kind === "neutral-pcm" || kind === "neutral-update";
  const averageMode = process.env["AS_SIMD_STABLE_AVERAGE"];
  const value = b.getExpressionInfo(store.value) as b.BinaryInfo;
  const average = kind === "neutral-update" && (averageMode === "equal" || averageMode === "rounded") &&
    value.id === b.BinaryId && [b.AvgrUVecI8x16, b.AvgrUVecI16x8].includes(value.op) &&
    b.getExpressionId(value.left) === b.LoadId && b.getExpressionId(value.right) === b.LoadId ? averageMode : undefined;
  if (neutralUpdate) {
    const pcm = value.id === b.BinaryId && [b.AddSatSVecI16x8, b.SubVecI16x8].includes(value.op);
    const bitmap = value.id === b.BinaryId && [b.AndVec128, b.AndNotVec128, b.OrVec128, b.XorVec128].includes(value.op) &&
      b.getExpressionId(value.left) === b.LoadId && b.getExpressionId(value.right) === b.LoadId;
    if (!pcm && !average && (kind !== "neutral-update" || !bitmap && bitwiseLoads(store.value, true) !== 3)) return 0;
  }
  const fixed = kind === "fixed-point" ? fixedPointMap(m, store.value) : undefined;
  if (kind === "fixed-point" && !fixed) return 0;
  const resumableSparse = kind === "resumable-sparse" || neutralUpdate || fixed !== undefined;
  const adaptiveSparse = kind === "adaptive-sparse" || resumableSparse;
  const skipUnchanged = kind === "sparse-update" || adaptiveSparse;
  const update = skipUnchanged && !fixed ? sparseUpdate(store.value, dst, resumableSparse, average !== undefined) : undefined;
  if (skipUnchanged && !update && !fixed) return 0;
  const allOnes = fixed?.test === "saturated" || (update !== undefined && value.op === b.AndVec128);

  const reads = new Map<number, number>();
  const singleInput = selection === "single-input";
  let loadCount = 0;
  let operations = 0;
  let roots = 0;
  let edgeInputs = 0;
  let f64Edges = 0;
  let f32Root = false;
  let writesVectorLocal = storeIndex !== 0;
  const stage = kind === "float-stages" ? isSquareRoot : kind === "float-edges" ? isEdgeRounding : undefined;
  function independent(expr: number): boolean {
    const n = b.getExpressionInfo(expr);
    if (n.type !== b.v128) return false;
    switch (n.id) {
      case b.LoadId: {
        const load = n as b.LoadInfo;
        const ptr = localIndex(load.ptr);
        if (
          load.isAtomic ||
          load.bytes !== 16 ||
          ptr === undefined ||
          !strides.has(ptr)
        )
          return false;
        reads.set(ptr, Math.max(reads.get(ptr) ?? 0, load.offset >>> 0));
        loadCount++;
        return true;
      }
      case b.ConstId:
      case b.LocalGetId:
        return true;
      case b.LocalSetId: {
        if (!stageLocals) return false;
        const set = vectorSet(expr);
        if (!set?.isTee) return false;
        writesVectorLocal = true;
        return independent(set.value);
      }
      case b.BlockId: {
        if (!stageLocals) return false;
        const { children, name } = n as b.BlockInfo;
        return !name && !!children.length && children.slice(0, -1).every(child => {
          const set = vectorSet(child);
          if (!set || set.isTee) return false;
          writesVectorLocal = true;
          return independent(set.value);
        }) && independent(children[children.length - 1]);
      }
      case b.UnaryId: {
        const unary = n as b.UnaryInfo;
        if (isSquareRoot(unary.op)) {
          roots++;
          f32Root ||= unary.op === b.SqrtVecF32x4;
        }
        if (kind === "float-edges" && isEdgeRounding(unary.op) && b.getExpressionId(unary.value) === b.LoadId) {
          edgeInputs++;
          if (unary.op === b.CeilVecF64x2 || unary.op === b.FloorVecF64x2) f64Edges++;
        }
        const floatSplat = unary.op === b.SplatVecF32x4 || unary.op === b.SplatVecF64x2;
        if (stageLocals && (floatSplat || integerSplats.has(unary.op))) {
          const input = b.getExpressionInfo(unary.value);
          if (input.id === b.ConstId) return true;
          if (input.id === b.LocalGetId) {
            const { index } = input as b.LocalGetInfo;
            if (index !== count && index !== savedCount && !strides.has(index)) return true;
          }
        }
        if (((stage || kind === "loads" || singleInput) && floatSplat || singleInput && integerSplats.has(unary.op)) &&
            b.getExpressionId(unary.value) === b.ConstId) return true;
        operations++;
        return independent(unary.value);
      }
      case b.BinaryId:
      case b.SIMDShuffleId: {
        operations++;
        const pair = n as b.BinaryInfo;
        return independent(pair.left) && independent(pair.right);
      }
      case b.SIMDTernaryId: {
        const select = n as b.SIMDTernaryInfo;
        if (select.op !== b.BitselectVec128 || process.env["AS_SIMD_GROUP_BITSELECT"] === "0") return false;
        operations++;
        return independent(select.a) && independent(select.b) && independent(select.c);
      }
      default:
        return false;
    }
  }
  const resultPipeline = kind === "end-result-pipeline";
  const lateLoads = kind === "end-late-loads";
  const quadLoads = kind === "end-quad-loads";
  const endPipeline = kind === "end-pipeline" || kind === "fold-end-pipeline" || resultPipeline || lateLoads || quadLoads;
  const compactPipeline = kind === "pipeline-compact" || foldPipeline;
  const pipelined = kind === "pipeline" || kind === "pipeline-desc" || compactPipeline || endPipeline;
  const reverse = kind === "reverse-tiles";
  const separate = reverse || kind === "disjoint-tiles";
  const endTiles = kind === "end-tiles-desc" || separate;
  const tiled = kind === "tiles" || kind === "tiles-desc" || endTiles || pipelined;
  const endPairs = kind === "end-pairs" || kind === "end-pairs-desc";
  const paired = kind === "pairs" || kind === "pairs-desc" || endPairs;
  const descending = localEndIndex || kind === "loads-desc" || kind === "bitwise-loads-desc" || kind === "locals-desc" ||
    kind === "tiles-desc" || endTiles || endPipeline || kind === "pipeline-desc" ||
    kind === "pairs-desc" || kind === "end-pairs-desc";
  const groupLoads = stageLocals || kind === "loads" || descending || tiled || paired || foldBitwise || stage !== undefined;
  const endIndexed = localEndIndex || kind === "end-index" || kind === "fold-end-index" || endPairs || endTiles || endPipeline;
  const misalignedBitwise = kind === "ordered-bitwise";
  const misalignedRelative = kind === "ordered-relative";
  const cursorRelative = kind === "ordered-cursor-relative";
  const cursorGroup = kind === "ordered-cursor" || cursorRelative;
  const ordered = kind === "ordered" || misalignedBitwise || misalignedRelative || cursorGroup;
  if (locals.some(expr => !independent(vectorSet(expr)!.value))) return 0;
  if (interleaveInputs !== undefined) for (const input of interleaveInputs) reads.set(input, 0);
  else if (!independent(fixed?.input ?? store.value)) return 0;
  if ((lateLoads || quadLoads) && [...reads.values()].some(offset => offset !== 0)) return 0;
  if (selection === "cursor-parity" && (reads.size !== 3 || !reads.has(dst) || bitwiseLoads(store.value, true) !== 3 ||
      [...reads.values()].some(offset => offset !== 0))) return 0;
  if (singleInput ? loadCount !== 1 || operations !== 1 :
      !reads.size || ((groupLoads || endIndexed) && (loadCount < (stageLocals ? 1 : 2) || loadCount > 3 ||
        reads.size !== loadCount))) return 0;
  if (stageLocals && (!writesVectorLocal || operations > 10)) return 0;
  if (masked && loadCount !== 2 && !(exactBlend && loadCount === 1)) return 0;
  if (separate && reads.has(dst)) return 0;
  if (overlapXor && !reads.has(dst)) return 0;
  if (shiftedStream) {
    if (shiftedStream.mode === "xor-delta") {
      if (reads.size !== 3 || !reads.has(dst) || [...reads.values()].some(offset => offset !== 0) ||
          bitwiseLoads(store.value, true) !== 3) return 0;
      const update = sparseUpdate(store.value, dst, false, false);
      if (!update) return 0;
      const { delta } = sparseOperands(m, m.copyExpression(store.value), update);
      return shiftLaneStream(m, func, delta, [...reads.keys()].filter(source => source !== dst), dst,
        count, label, shiftedStream, minBlocksOverride ?? 4096);
    }
    const op = b.getExpressionInfo(store.value) as b.UnaryInfo | b.BinaryInfo;
    if (shiftedStream.mode === "late-inputs" && shiftedStream.phase % 2 &&
        (op.op === b.SubVecI16x8 || op.op === b.AddSatSVecI16x8)) return 0;
    const measured = singleInput
      ? op.id === b.UnaryId ? op.op === b.AbsVecI16x8 : op.id === b.BinaryId &&
        (op.op === b.MulVecF32x4 || op.op === b.AddVecF32x4 || op.op === b.XorVec128)
      : op.id === b.BinaryId && (op.op === b.SubVecI16x8 ||
        (shiftedStream.mode === "late-inputs" && op.op === b.AvgrUVecI8x16));
    if (shiftedStream.measured && !measured) return 0;
    const sources = [...reads.keys()];
    const matched = singleInput ? sources.length === 1 :
      (selection === "paired-binary" || selection === "i16-pair") && sources.length === 2;
    return matched && sources.every(source => source !== dst && reads.get(source) === 0)
      ? shiftLaneStream(m, func, store.value, sources, dst, count, label, shiftedStream, minBlocksOverride ?? 4096) : 0;
  }
  if (kind === "float-stages" && (roots !== 1 || loadCount !== 2)) return 0;
  if (kind === "float-edges" && (edgeInputs !== 2 || loadCount !== 2)) return 0;
  if (selection === "f32-root" && (!f32Root || operations < 4)) return 0;
  if (selection === "f64-edges" && (f64Edges !== 2 || operations > 6)) return 0;
  // Larger expression trees need their intermediate vector registers.
  if (!singleInput && (factor === "auto" || tiled || paired || endIndexed && !localEndIndex) && operations >= loadCount) return 0;
  const width = wideStore && wideBytes && !wideStore.direct ? wideBytes / 16 :
    factor === "auto" ? (loadCount === 3 ? 4 : 8) : factor;
  if (wideBytes && (width * 16) % wideBytes !== 0) return 0;
  const staticOffsets = stageLocals || ordered || foldTiled || endTiles || endPipeline || (groupLoads || endIndexed) && !pipelined &&
    process.env["AS_SIMD_GROUP_MEMARGS"] === "1";
  const tileWidth = lateLoads ? width / 2 : quadLoads ? 4 : 2;
  const lastLoad = (endPipeline ? width + tileWidth - 1 : width - 1) * 16;
  if (staticOffsets && [...reads.values()].some(offset => offset > 0xffffffff - lastLoad)) return 0;
  const compactOrder = process.env["AS_SIMD_ORDERED_COMPACT"];
  const relativeOrder = cursorRelative || misalignedRelative || !cursorGroup && ordered && compactOrder === "relative";
  if (cursorGroup || misalignedBitwise || ordered && (compactOrder === "1" || relativeOrder)) {
    if (misalignedBitwise) {
      const andNot = value.id === b.BinaryId && value.op === b.AndNotVec128 && bitwiseLoads(store.value) === 2;
      const parity = loadCount === 3 && reads.has(dst) && bitwiseLoads(store.value, true) === 3;
      if ((!andNot && !parity) || reads.size !== loadCount || [...reads.values()].some(offset => offset !== 0)) return 0;
    }
    if (misalignedRelative) {
      const load = (expr: number) => b.getExpressionId(expr) === b.LoadId;
      const unary = b.getExpressionInfo(store.value) as b.UnaryInfo;
      const magnitude = unary.id === b.UnaryId && unary.op === b.AbsVecI16x8 && load(unary.value);
      const residual = process.env["AS_SIMD_ORDERED_RELATIVE_MAPS"] === "1" &&
        value.id === b.BinaryId && value.op === b.SubVecI16x8 && load(value.left) && load(value.right);
      const xor = value.id === b.BinaryId && value.op === b.XorVec128 && loadCount === 1 && operations === 1;
      if ((!magnitude && !residual && !xor) || reads.size !== loadCount || [...reads.values()].some(offset => offset !== 0)) return 0;
    }
    const i = m.i32;
    const get = (index: number) => m.local.get(index, b.i32);
    const step = width * 16;
    const minimum = Math.max(width, minBlocksOverride ?? 256);
    // Keep the end cursor less than one complete address-space traversal away.
    const limit = Math.min(0x0fffffff, maxBlocks ?? 0x0fffffff);
    if (minimum > limit) return 0;
    let valid = i.and(i.ge_u(get(count), i.const(minimum)), i.le_u(get(count), i.const(limit)));
    if (alignedStore) valid = i.and(valid, i.eqz(i.and(get(dst), i.const(15))));
    if (misalignedBitwise || misalignedRelative) {
      const lowBits = (index: number) => i.and(get(index), i.const(15));
      valid = i.and(valid, i.ne(lowBits(dst), i.const(0)));
      for (const source of reads.keys())
        if (source !== dst) valid = i.and(valid, i.eq(lowBits(dst), lowBits(source)));
    }
    const maxPages = m.getMemoryInfo().max;
    // The shared nonzero phase also rules out wrap at a full 4 GiB:
    // the last vector in each stream crosses the limit and traps first.
    if (!misalignedRelative && !(typeof maxPages === "number" && maxPages > 0 && maxPages < 65536)) {
      // With less than 4 GiB, every access reaching the last 16 bytes of
      // the address space traps before a +16 cursor can wrap. Keeping
      // memory operations in order lets us use offsets without checking
      // each span, including when a later access traps after earlier stores.
      valid = i.and(valid, i.lt_u(m.memory.size(), i.const(65536)));
    }
    const address = relativeOrder ? new EndIndexedAddresses(m, strides, savedCount) : undefined;
    const orderedStores = Array.from({ length: width }, (_, index) => {
      const operation = new StreamOffsets(m, index * 16).copy(body[0]);
      return address ? address.rewriteStore(operation) : operation;
    });
    const groupedBytes = i.shl(i.and(get(count), i.const(-width)), i.const(4));
    const tail = m.local.set(count, i.and(get(count), i.const(width - 1)));
    if (relativeOrder) {
      // Each cursor is already positioned at the tail. The shared byte
      // displacement advances toward zero and doubles as the loop test.
      const cursorEnd = [...strides.keys()].map(index =>
        m.local.set(index, i.sub(get(index), get(savedCount))));
      return m.if(valid, m.block(null, [
        m.local.set(savedCount, i.sub(i.const(0), groupedBytes)), ...cursorEnd, tail,
        m.loop(label, m.block(null, [
          ...orderedStores,
          m.br(label, m.local.tee(savedCount, i.add(get(savedCount), i.const(step)), b.i32)),
        ])),
      ]));
    }
    const advance = [...strides.keys()].map(index => m.local.set(index, i.add(get(index), i.const(step))));
    return m.if(valid, m.block(null, [
      m.local.set(savedCount, i.add(get(dst), groupedBytes)),
      tail,
      m.loop(label, m.block(null, [
        ...orderedStores, ...advance, m.br(label, i.ne(get(dst), get(savedCount))),
      ])),
    ]));
  }
  const exitSparse = label + "-dense";
  const counted = kind === "bitwise" || groupLoads || wordGroup || endIndexed || skipUnchanged || ordered || !!interleaveInputs || !!wideStore;
  const minBlocks = minBlocksOverride ?? (kind === "bitwise-loads-desc" ? 4096 :
    selection === "i16-pair" ? 1024 : counted ? 256 : width * 4);
  const denseStreak = resumableSparse ? raw._BinaryenFunctionAddVar(func, b.i32) : undefined;
  const alias = update?.alias;
  const deltaPointer = alias ? raw._BinaryenFunctionAddVar(func, b.i32) : undefined;
  const get = (index: number) => m.local.get(index, b.i32);
  const getCount = () => get(count);
  const bytes = raw._BinaryenFunctionAddVar(func, b.i64);
  const limit = raw._BinaryenFunctionAddVar(func, b.i64);
  const wide = (index: number) => m.i64.extend_u(get(index));
  const end = (index: number, offset: number) =>
    m.i64.add(
      wide(index),
      m.i64.add(m.local.get(bytes, b.i64), m.i64.const(offset)),
    );
  const inside = (index: number, offset: number) =>
    m.i64.le_u(end(index, offset), m.local.get(limit, b.i64));
  let valid = inside(dst, 0);
  // Zero is the loop sentinel. A complete 4 GiB span cannot use it as
  // the initial wrapped displacement, so leave that span to the fallback.
  if (endIndexed)
    valid = m.i32.and(valid, m.i64.lt_u(m.local.get(bytes, b.i64), m.i64.const(0x100000000n)));
  const forwardOverlap = overlapOnly || process.env["AS_SIMD_GROUPED_FORWARD_OVERLAP"] === "1" && !skipUnchanged && !wideStore;
  const readAhead = width + (pipelined ? tileWidth : 0);
  const overlappingInputs: number[] = [];
  for (const [src, offset] of reads) {
    valid = m.i32.and(valid, inside(src, offset));
    if (overlapOnly && src !== dst) {
      const start = m.i64.add(wide(src), m.i64.const(offset));
      overlappingInputs.push(m.i32.and(m.i64.lt_u(start, wide(dst)), m.i64.lt_u(wide(dst), end(src, offset))));
    }
    if (singleInput) {
      // The Wago schedule favors aligned vector pairs. Run an unaligned
      // span through the original loop and its alignment handling.
      const addresses = m.i32.or(get(dst), m.i32.add(get(src), m.i32.const(offset)));
      valid = m.i32.and(valid, m.i32.eqz(m.i32.and(addresses, m.i32.const(15))));
    }
    if (separate) {
      // Reversing the groups requires that none of the writes feed a read.
      // Use the same guard for the forward control.
      valid = m.i32.and(valid, m.i32.or(m.i64.le_u(end(dst, 0), wide(src)),
        m.i64.le_u(end(src, offset), wide(dst))));
    } else if (src !== dst && !ordered) {
      let right = m.i64.le_u(end(src, offset), wide(dst));
      if (forwardOverlap) {
        // A group can read ahead by its full width and a pipelined group
        // can also read the next pair. When those reads end before the
        // first store, subsequent groups still observe earlier writes.
        const readEnd = m.i64.add(wide(src), m.i64.const(readAhead * 16 + offset));
        const batchSafe = m.i64.le_u(readEnd, wide(dst));
        right = minBlocks >= readAhead ? batchSafe : m.i32.or(right, batchSafe);
      }
      valid = m.i32.and(valid, m.i32.or(m.i32.le_u(get(dst), get(src)), right));
    }
  }
  let aliasMatches: number | undefined;
  if (alias) {
    const matches = (src: number) => m.i32.eq(get(dst), get(src));
    aliasMatches = alias.either ? m.i32.or(matches(alias.destination), matches(alias.delta)) : matches(alias.destination);
    if (!average) valid = m.i32.and(valid, aliasMatches);
  }
  // In dst ^= a ^ b, any two equal cursors cancel before the store. Keep the
  // span and forward-order proof because the source that survives may overlap.
  let aliasCopy: { matches: number; operation: number } | undefined;
  if (kind === "neutral-update" && update && reads.size === 3 &&
      [...reads.values()].every(offset => offset === 0) &&
      (m.getFeatures() & b.Features.BulkMemory) &&
      process.env["AS_SIMD_BULK_MEMORY"] !== "0" && process.env["AS_SIMD_BULK_ALIAS_XOR"] !== "0") {
    const { op, delta } = sparseOperands(m, m.copyExpression(store.value), update);
    const pair = b.getExpressionInfo(delta) as b.BinaryInfo;
    if (op === b.XorVec128 && pair.id === b.BinaryId && pair.op === b.XorVec128) {
      const a = b.getExpressionInfo(pair.left) as b.LoadInfo;
      const bLoad = b.getExpressionInfo(pair.right) as b.LoadInfo;
      const left = a.id === b.LoadId && localIndex(a.ptr);
      const right = bLoad.id === b.LoadId && localIndex(bLoad.ptr);
      if (typeof left === "number" && typeof right === "number") {
        const equal = (x: number, y: number) => m.i32.eq(get(x), get(y));
        const length = () => m.i32.wrap(m.local.get(bytes, b.i64));
        const source = m.select(equal(dst, left), get(right), get(left));
        aliasCopy = {
          matches: m.i32.or(equal(left, right), m.i32.or(equal(dst, left), equal(dst, right))),
          operation: m.block(null, [
            m.if(m.i32.ne(get(left), get(right)), m.memory.copy(get(dst), source, length())),
            ...[...strides.keys()].map(index => m.local.set(index, m.i32.add(get(index), length()))),
            m.local.set(count, m.i32.const(0)),
          ]),
        };
      }
    }
  }
  const compute: number[] = [];
  const stores: number[] = [];
  const iterationLoads: number[][] = [];
  const results = resultPipeline
    ? [0, 1].map(() => raw._BinaryenFunctionAddVar(func, b.v128)) : [];
  const pairInputs = resultPipeline ? results.map(() =>
    Array.from({ length: loadCount }, () => raw._BinaryenFunctionAddVar(func, b.v128))) : undefined;
  const calculate: number[] = [];
  const bodySchedule: number[] = [];
  const partials: number[] = [];
  const deltas: number[] = [];
  const nestedLeft = foldBitwise &&
    b.getExpressionId((b.getExpressionInfo(store.value) as b.BinaryInfo).left) === b.BinaryId;
  const addresses = endIndexed ? new EndIndexedAddresses(m, strides, savedCount) : undefined;
  const serialWords = selection === "seed-serial" || process.env["AS_SIMD_MIXED_PIPELINE_ORDER"] === "serial";
  const wideInitializers: number[] = [];
  const widePointers = new Map<string, number>();
  if (wideStore && wideBytes) {
    for (let displacement = 0; displacement < width * 16; displacement += wideBytes) {
      bodySchedule.push(wideStore.emit((ptr, offset) => {
        if (wideStore.direct) {
          const delta = offset + displacement;
          const base = m.copyExpression(ptr);
          return delta ? m.i32.add(base, m.i32.const(delta)) : base;
        }
        if (!offset) return m.copyExpression(ptr);
        // Use loop cursors as plugin operands. The native ABI expects a
        // materialized pointer and cannot consume a deferred address tree.
        const index = localIndex(ptr)!;
        const key = index + ":" + offset;
        let cursor = widePointers.get(key);
        if (cursor === undefined) {
          cursor = raw._BinaryenFunctionAddVar(func, b.i32);
          widePointers.set(key, cursor);
          wideInitializers.push(m.local.set(cursor, m.i32.add(get(index), m.i32.const(offset))));
        }
        return get(cursor);
      }));
    }
  }
  // Keep local updates and stores in original iteration order. Only loads
  // from checked cursor addresses move across an iteration boundary.
  const original = locals.length ? m.v128.store(store.offset, store.align, m.copyExpression(store.ptr),
    m.block(null, [...locals.map(expr => m.copyExpression(expr)), m.copyExpression(store.value)], b.v128)) : body[storeIndex];
  for (let i = 0; !wideStore && i < width; ++i) {
    if (interleave && i % interleave.period === 0) {
      const wordIteration = copyAt(interleave.body, strides, i);
      if (serialWords || interleave.period === 1) {
        bodySchedule.push(wordIteration);
        continue;
      }
      const word = b.getExpressionInfo(wordIteration) as b.BlockInfo;
      const next = copyAt(body[0], strides, i + 1);
      const vector = b.getExpressionInfo(next) as b.StoreInfo;
      if (selection === "seed-ahead") {
        const seed = splitSharedSeed(m, func, vector.value);
        if (!seed) return 0;
        raw._BinaryenStoreSetValue(next, seed.result);
        bodySchedule.push(word.children[0], seed.setup, ...word.children.slice(1), next);
        ++i;
        continue;
      }
      const saved = raw._BinaryenFunctionAddVar(func, b.v128);
      raw._BinaryenStoreSetValue(next, m.local.get(saved, b.v128));
      // The complete-span guard permits the next iteration's load to move
      // before either GP store. Commit outputs in their original order.
      bodySchedule.push(word.children[0], m.local.set(saved, vector.value), ...word.children.slice(1), next);
      ++i;
      continue;
    }
    if (interleaveInputs) {
      bodySchedule.push(copyAt(body[0], strides, i));
      continue;
    }
    if (ordered) {
      // The complete-span guard proves that adding the displacement
      // cannot wrap. Keep each original load/store sequence together.
      bodySchedule.push(new StreamOffsets(m, i * 16).copy(body[0]));
      continue;
    }
    // The checked span proves that each iteration's constant displacement
    // can be added by the memory instruction without changing i32 wrap.
    let operation = staticOffsets ? new StreamOffsets(m, i * 16).copy(original) : copyAt(original, strides, i);
    if (addresses) operation = addresses.rewriteStore(operation);
    const copy = b.getExpressionInfo(operation) as b.StoreInfo;
    if (fixed) {
      const slot = raw._BinaryenFunctionAddVar(func, b.v128);
      const input = () => m.local.get(slot, b.v128);
      compute.push(m.local.set(slot, m.v128.load(copy.offset, 1, m.copyExpression(copy.ptr))));
      let result = fixedPointResult(m, fixed, input());
      if (fixed.test === "compare") {
        const mapped = raw._BinaryenFunctionAddVar(func, b.v128);
        const change = raw._BinaryenFunctionAddVar(func, b.v128);
        compute.push(m.local.set(mapped, result));
        result = m.local.get(mapped, b.v128);
        compute.push(m.local.set(change, m.v128.xor(input(), m.copyExpression(result))));
        deltas.push(change);
      } else deltas.push(slot);
      raw._BinaryenStoreSetValue(operation, result);
      stores.push(operation);
      continue;
    }
    if (update) {
      const { op, original: input, delta: change } = sparseOperands(m, copy.value, update);
      const slot = raw._BinaryenFunctionAddVar(func, b.v128);
      const deltaInput = deltaPointer === undefined ? change :
        m.v128.load(i * 16, 1, get(deltaPointer));
      compute.push(m.local.set(slot, deltaInput));
      const delta = m.local.get(slot, b.v128);
      const original = deltaPointer === undefined ? input :
        m.v128.load(copy.offset, 1, m.copyExpression(copy.ptr));
      if (average) {
        const prior = raw._BinaryenFunctionAddVar(func, b.v128);
        const difference = raw._BinaryenFunctionAddVar(func, b.v128);
        const old = () => m.local.get(prior, b.v128);
        compute.push(m.local.set(prior, original));
        let result = raw._BinaryenBinary(m.ptr, op, old(), delta);
        if (average === "rounded") {
          const blended = raw._BinaryenFunctionAddVar(func, b.v128);
          compute.push(m.local.set(blended, result));
          result = m.local.get(blended, b.v128);
        }
        const compare = average === "equal" ? m.local.get(slot, b.v128) : m.copyExpression(result);
        compute.push(m.local.set(difference, m.v128.xor(old(), compare)));
        deltas.push(difference);
        raw._BinaryenStoreSetValue(operation, result);
      } else {
        deltas.push(slot);
        raw._BinaryenStoreSetValue(operation, raw._BinaryenBinary(m.ptr, op,
          update.side === "left" ? original : delta, update.side === "left" ? delta : original));
      }
      stores.push(operation);
      continue;
    }
    if (wordGroup && (kind === "gp" || i % 2 === 0)) {
      for (const offset of [0, 8]) {
        const word = raw._BinaryenFunctionAddVar(func, b.i64);
        compute.push(m.local.set(word, bitwiseWord(m, copy.value, offset)));
        stores.push(m.i64.store(copy.offset + offset, Math.min(copy.align, 8),
          m.copyExpression(copy.ptr), m.local.get(word, b.i64)));
      }
      continue;
    }
    const value = copy.value;
    if (groupLoads) {
      const schedule = new HoistVectorLoads(m, func, stage, pairInputs?.[i & 1], lateLoads);
      const expression = schedule.schedule(value);
      if (foldBitwise) {
        const { op, left, right } = b.getExpressionInfo(expression) as b.BinaryInfo;
        const slot = raw._BinaryenFunctionAddVar(func, b.v128);
        partials.push(m.local.set(slot, nestedLeft ? left : right));
        const partial = m.local.get(slot, b.v128);
        raw._BinaryenStoreSetValue(operation, raw._BinaryenBinary(m.ptr, op,
          nestedLeft ? partial : left, nestedLeft ? right : partial));
      } else if (resultPipeline) {
        const result = results[i & 1];
        calculate.push(m.local.set(result, expression));
        raw._BinaryenStoreSetValue(operation, m.local.get(result, b.v128));
      } else raw._BinaryenStoreSetValue(operation, expression);
      iterationLoads.push(schedule.loads);
      if (stage) partials.push(...schedule.roots);
    } else {
      const slot = raw._BinaryenFunctionAddVar(func, b.v128);
      compute.push(m.local.set(slot, value));
      raw._BinaryenStoreSetValue(operation, m.local.get(slot, b.v128));
    }
    stores.push(operation);
    if (pairMixed) bodySchedule.push(...compute.splice(0), ...stores.splice(0));
  }
  if (groupLoads && descending && !tiled && !paired) {
    // Accessing the farthest lane first lets a backend reuse that bounds check
    // for the lower offsets. The complete-span guard already proved all accesses.
    iterationLoads.reverse();
    if (!stageLocals) stores.reverse();
  }
  const prefix: number[] = [];
  const firstResult: number[] = [];
  let lastPair: number[] = [];
  if (update || fixed) {
    // The span guard accounts for memory accesses bypassed by the test.
    const changed = anyChanged(m, deltas.map(delta => m.local.get(delta, b.v128)), allOnes, fixed);
    if (denseStreak === undefined) {
      bodySchedule.push(...compute, m.if(changed, m.block(null, stores)));
    } else {
      // The counted loop has not advanced this group yet. Restore the
      // unprocessed groups to the tail count before resuming the dense path.
      const active = m.local.tee(denseStreak, m.i32.add(get(denseStreak), m.i32.const(1)), b.i32);
      const resume = m.if(m.i32.ge_u(active, m.i32.const(8)), m.block(null, [
        m.local.set(count, m.i32.add(getCount(), m.i32.mul(get(savedCount), m.i32.const(width)))),
        m.br(exitSparse),
      ]));
      bodySchedule.push(...compute, m.if(changed,
        m.block(null, [resume, ...stores]), m.local.set(denseStreak, m.i32.const(0))));
    }
  } else if (foldBitwise) {
    // Combine the first two streams pair by pair. Only the partial results
    // remain live while loading the third stream. Retire pairs in address
    // order so a forward-safe alias with the late input stays safe.
    const early = nestedLeft ? [0, 1] : [1, 2];
    const late = nestedLeft ? 2 : 0;
    const earlyPair = (i: number) => early.flatMap(input => [iterationLoads[i + 1][input], iterationLoads[i][input]]);
    const latePair = (i: number) => [iterationLoads[i + 1][late], iterationLoads[i][late]];
    if (foldTiled) {
      // Issue the next tile's loads alongside the current tile's final
      // input. Retiring the current pair limits how many results stay live.
      bodySchedule.push(...earlyPair(0), partials[1], partials[0]);
      for (let i = 0; i < width - 2; i += 2) {
        bodySchedule.push(...latePair(i), ...earlyPair(i + 2), stores[i + 1], stores[i], partials[i + 3], partials[i + 2]);
      }
      bodySchedule.push(...latePair(width - 2), stores[width - 1], stores[width - 2]);
    } else {
      for (let i = width - 2; i >= 0; i -= 2) {
        const schedule = foldPipeline && i === 0 ? prefix : bodySchedule;
        schedule.push(...earlyPair(i), partials[i + 1], partials[i]);
      }
      for (let i = 0; i < width; i += 2) {
        const schedule = foldPipeline && i === width - 2 ? lastPair : bodySchedule;
        schedule.push(...latePair(i), stores[i + 1], stores[i]);
      }
    }
  } else if (lateLoads) {
    // Carry the first input across tiles and leave the other operands next
    // to their consumers. Retire in forward order: a late load may alias a
    // later destination vector, which must still contain its old bytes.
    for (let i = 0; i < tileWidth; i++) prefix.push(iterationLoads[i][0]);
    for (let start = 0; start < width; start += tileWidth) {
      const next = start + tileWidth;
      if (next < width) {
        for (let i = next; i < next + tileWidth; i++) bodySchedule.push(iterationLoads[i][0]);
        bodySchedule.push(...stores.slice(start, next));
      } else lastPair = stores.slice(start, next);
    }
  } else if (tiled || paired) {
    // Load tiles from each input. Tiling keeps one extra tile live across
    // the stores. Tiles always advance in address order for safe forward aliasing.
    const pair = tileWidth;
    const order = Array.from({ length: pair }, (_, i) => descending ? pair - i - 1 : i);
    for (let start = 0; start < width; start += pair) {
      const before = pipelined && start === 0 ? prefix : bodySchedule;
      for (let input = 0; input < loadCount; ++input)
        for (const index of order) before.push(iterationLoads[start + index][input]);
      if (paired || start) {
        const first = paired ? start : start - pair;
        for (const index of order) bodySchedule.push(stores[first + index]);
      }
      if (resultPipeline) {
        // Keep only the completed pair across the next tile's loads.
        // The first pair is carried as results across the backedge.
        const schedule = start === 0 ? firstResult : bodySchedule;
        schedule.push(...order.map(index => calculate[start + index]));
      }
    }
    if (tiled) {
      lastPair = order.map(index => stores[width - pair + index]);
      if (!pipelined) bodySchedule.push(...lastPair);
    }
  } else if (!ordered && !interleaveInputs) {
    if (groupLoads) {
      for (let input = 0; input < loadCount; ++input)
        for (const iteration of iterationLoads) compute.push(iteration[input]);
    }
    if (stage) compute.push(...partials);
    bodySchedule.push(...compute, ...stores);
  }
  const canGroup = () => m.i32.ge_u(getCount(), m.i32.const(width));
  const groups = () => get(savedCount);
  const backedge = endIndexed
    ? [m.br(label, m.local.tee(savedCount, m.i32.add(groups(), m.i32.const(width * 16)), b.i32))]
    : counted
    ? [m.br(label, m.local.tee(savedCount, m.i32.sub(groups(), m.i32.const(1)), b.i32))]
    : [m.local.set(count, m.i32.sub(getCount(), m.i32.const(width))), m.br(label, canGroup())];
  const advance = [...strides.keys(), ...widePointers.values()].map((i) =>
    m.local.set(i, m.i32.add(get(i), m.i32.const(width * 16))),
  );
  if (deltaPointer !== undefined)
    advance.push(m.local.set(deltaPointer, m.i32.add(get(deltaPointer), m.i32.const(width * 16))));
  // The prefix fills the first pair's input slots. Each complete backedge
  // refills those slots after their stores, before retiring the last pair.
  // Drain the final group without a speculative read beyond the checked span.
  let loop: number;
  if (endPipeline) {
    const step = width * 16;
    const next = new StreamOffsets(m, step);
    const moved = m.local.tee(savedCount, m.i32.add(groups(), m.i32.const(step)), b.i32);
    const nextPair = prefix.map(load => next.copy(load));
    const retire = lastPair.map(operation => m.copyExpression(operation));
    const finish = firstResult.map(operation => m.copyExpression(operation));
    const layout = process.env["AS_SIMD_END_PIPELINE_LAYOUT"];
    const compact = layout === "compact" || layout === undefined &&
      kind === "end-pipeline" && selection === "paired-binary" && width === 8 &&
      simdTarget() === "arm64" && process.env["AS_SIMD_ENGINE"] === "v8" &&
      value.id === b.BinaryId && value.op === b.AddSatSVecI16x8;
    if (compact) {
      const drain = label + "-drain";
      // Execute the shared body even for one group. Exit before priming
      // a nonexistent group, with the last stores still at the current offset.
      loop = m.block(null, [
        ...prefix, ...firstResult,
        m.block(drain, [m.loop(label, m.block(null, [
          ...bodySchedule,
          m.br(drain, m.i32.eq(groups(), m.i32.const(-step))),
          ...nextPair, ...retire, ...finish,
          m.drop(moved), m.br(label),
        ]))]),
        ...lastPair,
        m.local.set(savedCount, m.i32.const(0)),
      ]);
    } else {
      // Stop before the final group, whose drain reads only its own inputs.
      loop = m.block(null, [
        ...prefix, ...firstResult,
        m.if(m.i32.ne(groups(), m.i32.const(-step)), m.loop(label, m.block(null, [
          ...bodySchedule, ...nextPair, ...retire, ...finish,
          m.br(label, m.i32.ne(moved, m.i32.const(-step))),
        ]))),
        ...bodySchedule.map(operation => m.copyExpression(operation)),
        ...lastPair,
        m.local.set(savedCount, m.i32.const(0)),
      ]);
    }
  } else if (pipelined) {
    const nextLoads = prefix.map(load => copyAt(load, strides, width));
    if (compactPipeline) {
      const drain = label + "-drain";
      loop = m.block(null, [
        ...prefix,
        m.block(drain, [m.loop(label, m.block(null, [
          ...bodySchedule,
          m.br(drain, m.i32.eqz(m.local.tee(savedCount, m.i32.sub(groups(), m.i32.const(1)), b.i32))),
          ...nextLoads,
          ...lastPair.map(operation => m.copyExpression(operation)),
          ...advance.map(operation => m.copyExpression(operation)),
          m.br(label),
        ]))]),
        ...lastPair,
        ...advance,
      ]);
    } else {
      loop = m.block(null, [
        ...prefix,
        m.if(m.local.tee(savedCount, m.i32.sub(groups(), m.i32.const(1)), b.i32),
          m.loop(label, m.block(null, [...bodySchedule, ...nextLoads, ...lastPair, ...advance, ...backedge]))),
        ...bodySchedule.map(operation => m.copyExpression(operation)),
        ...lastPair.map(operation => m.copyExpression(operation)),
        ...advance.map(operation => m.copyExpression(operation)),
      ]);
    }
  } else if (reverse) {
    const step = width * 16;
    // The offset initially points past the last full group. Count down
    // before the first memory access, including for a single group.
    loop = m.block(null, [
      m.loop(label, m.block(null, [
        m.local.set(savedCount, m.i32.sub(groups(), m.i32.const(step))),
        ...bodySchedule,
        m.br(label, groups()),
      ])),
      ...[...strides.keys()].map(index => m.local.set(index,
        m.i32.add(get(index), m.i32.and(m.i32.wrap(m.local.get(bytes, b.i64)), m.i32.const(-step))))),
    ]);
  } else {
    loop = m.loop(label, m.block(null, [...bodySchedule, ...(endIndexed ? [] : advance), ...backedge]));
    if (denseStreak !== undefined) loop = m.block(exitSparse, [loop]);
  }
  const groupCount = m.i32.shr_u(getCount(), m.i32.const(Math.log2(width)));
  const setup = reverse ? [m.local.set(savedCount, m.i32.mul(groupCount, m.i32.const(width * 16)))] : endIndexed
    ? [
      m.local.set(savedCount, m.i32.mul(groupCount, m.i32.const(-width * 16))),
      // Advance each cursor to its value at the start of the tail. The
      // negative displacement then visits the body in original order.
      ...[...strides.keys()].map(i => m.local.set(i, m.i32.sub(get(i), groups()))),
    ]
    : [m.local.set(savedCount, groupCount)];
  if (denseStreak !== undefined) setup.push(m.local.set(denseStreak, m.i32.const(0)));
  setup.push(...wideInitializers);
  const minimum = m.i32.ge_u(getCount(), m.i32.const(minBlocks));
  let inRange = maxBlocks === undefined ? minimum :
    m.i32.and(minimum, m.i32.le_u(getCount(), m.i32.const(maxBlocks)));
  if (alignedStore) inRange = m.i32.and(inRange, m.i32.eqz(m.i32.and(get(dst), m.i32.const(15))));
  if (fixed && fixed.source !== dst) inRange = m.i32.and(inRange, m.i32.eq(get(dst), get(fixed.source)));
  if (average && aliasMatches !== undefined) inRange = m.i32.and(inRange, aliasMatches);
  const copySafe = aliasCopy && m.i32.and(m.copyExpression(valid),
    m.i64.lt_u(m.local.get(bytes, b.i64), m.i64.const(0x100000000n)));
  if (adaptiveSparse && (update || fixed)) {
    const quarter = () => m.i32.shr_u(getCount(), m.i32.const(2));
    const probes = [m.i32.const(0), ...[16, 32, 48].map(scale => m.i32.mul(quarter(), m.i32.const(scale)))];
    let sampleDelta: (offset: number) => number;
    if (fixed) {
      const slot = raw._BinaryenFunctionAddVar(func, b.v128);
      sampleDelta = offset => {
        const input = m.v128.load(0, 1, m.i32.add(get(dst), offset));
        if (fixed.test !== "compare") return anyChanged(m, [input], allOnes, fixed);
        const original = m.local.tee(slot, input, b.v128);
        const result = fixedPointResult(m, fixed, m.local.get(slot, b.v128));
        return m.v128.any_true(m.v128.xor(original, result));
      };
    } else if (deltaPointer !== undefined) {
      const prior = average === "rounded" ? raw._BinaryenFunctionAddVar(func, b.v128) : undefined;
      sampleDelta = offset => {
        const other = m.v128.load(0, 1, m.i32.add(get(deltaPointer), offset));
        if (!average) return anyChanged(m, [other], allOnes);
        const input = m.v128.load(0, 1, m.i32.add(get(dst), m.copyExpression(offset)));
        if (prior === undefined) return m.v128.any_true(m.v128.xor(input, other));
        // An unsigned rounded average can also equal its first operand
        // when the other lane is one smaller. Test the actual output.
        const result = raw._BinaryenBinary(m.ptr, value.op, m.local.get(prior, b.v128), other);
        return m.v128.any_true(m.v128.xor(m.local.tee(prior, input, b.v128), result));
      };
    } else if (update) {
      const position = raw._BinaryenFunctionAddVar(func, b.i32);
      const indexed = new EndIndexedAddresses(m, strides, position);
      sampleDelta = offset => {
        const sample = b.getExpressionInfo(indexed.rewriteStore(m.copyExpression(body[0]))) as b.StoreInfo;
        const { delta } = sparseOperands(m, sample.value, update);
        return m.block(null, [m.local.set(position, offset), anyChanged(m, [delta], allOnes)], b.i32);
      };
    } else throw new Error("Sparse update without a source");
    const active = probes.map(sampleDelta).reduce((a, b) => m.i32.add(a, b));
    // Sampling only chooses a schedule. Every group still tests its delta.
    let sample = m.i32.le_u(active, m.i32.const(1));
    if (alias && deltaPointer !== undefined) {
      const other = alias.either ?
        m.select(m.i32.eq(get(dst), get(alias.destination)), get(alias.delta), get(alias.destination)) : get(alias.delta);
      sample = m.block(null, [m.local.set(deltaPointer, other), sample], b.i32);
    }
    valid = m.if(valid, sample, m.i32.const(0));
  }
  const grouped = m.if(valid, counted ? m.block(null, [
    ...setup,
    m.local.set(count, m.i32.and(getCount(), m.i32.const(width - 1))),
    loop,
  ]) : loop);
  const memoryLimit = m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16)));
  const checked = aliasCopy && copySafe
    ? m.if(m.if(aliasCopy.matches, copySafe, m.i32.const(0)), aliasCopy.operation, grouped)
    : grouped;
  const guarded = overlapOnly ?
    [m.if(overlappingInputs.reduce((a, b) => m.i32.or(a, b), m.i32.const(0)), m.block(null, [memoryLimit, checked]))] :
    [memoryLimit, checked];
  return m.if(
    inRange,
    m.block(null, [
      m.local.set(bytes, m.i64.shl(m.i64.extend_u(getCount()), m.i64.const(4))),
      ...guarded,
    ]),
  );
}

type SparseUpdate = {
  side: "left" | "right";
  nested?: "left" | "right";
  alias?: { destination: number; delta: number; either: boolean };
};

type FixedPointMap = { source: number; input: number } & (
  { test: "abs8" | "abs16" } |
  { test: "saturated" | "compare"; op: number; constant: number; inputOnLeft: boolean }
);

function fixedPointMap(m: b.Module, expr: number): FixedPointMap | undefined {
  const value = b.getExpressionInfo(expr);
  const cursor = (input: number) => {
    const load = b.getExpressionInfo(input) as b.LoadInfo;
    return load.id === b.LoadId && load.offset === 0 ? localIndex(load.ptr) : undefined;
  };
  if (value.id === b.UnaryId) {
    const { op, value: input } = value as b.UnaryInfo;
    if (op !== b.AbsVecI8x16 && op !== b.AbsVecI16x8) return;
    const source = cursor(input);
    if (source !== undefined) return { source, input, test: op === b.AbsVecI8x16 ? "abs8" : "abs16" };
  }
  if (value.id !== b.BinaryId) return;
  const { op, left, right } = value as b.BinaryInfo;
  const saturated = op === b.AddSatUVecI8x16;
  if (!saturated && ![b.GtUVecI8x16, b.GeUVecI8x16, b.LtUVecI8x16, b.LeUVecI8x16].includes(op)) return;
  const inputOnLeft = cursor(left) !== undefined;
  const input = inputOnLeft ? left : right;
  const source = cursor(input);
  const constant = integerSplat(m, inputOnLeft ? right : left, 8);
  if (source !== undefined && constant !== undefined)
    return { source, input, test: saturated ? "saturated" : "compare", op, constant, inputOnLeft };
  return undefined;
}

function fixedPointResult(m: b.Module, map: FixedPointMap, input: number): number {
  if (map.test === "saturated" || map.test === "compare") {
    const constant = m.v128.const(Array(16).fill(map.constant));
    return raw._BinaryenBinary(m.ptr, map.op, map.inputOnLeft ? input : constant, map.inputOnLeft ? constant : input);
  }
  return map.test === "abs8" ? m.i8x16.abs(input) : m.i16x8.abs(input);
}

/** Use one bulk fill for a long uniform prefix of a disjoint unary map. */
export function uniformOutputPrefix(m: b.Module, func: number, body: number[], count: number, saved: number, label: string) {
  if (!m.hasMemory() || !(m.getFeatures() & b.Features.BulkMemory) ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes) ||
      m.getMemoryInfo().shared || body.length !== 3) return 0;
  if (b.getExpressionId(body[0]) !== b.StoreId) return 0;
  const store = b.getExpressionInfo(body[0]) as b.StoreInfo;
  const dst = local(store.ptr);
  if (dst === undefined || store.bytes !== 16 || store.offset || store.isAtomic) return 0;
  const map = fixedPointMap(m, store.value);
  if (!map || map.source === dst) return 0;
  const src = map.source;
  const load = b.getExpressionInfo(map.input) as b.LoadInfo;
  if (load.bytes !== 16 || load.isAtomic || load.type !== b.v128) return 0;
  const pending = new Set([src, dst]);
  if (pending.has(count) || pending.has(saved)) return 0;
  for (const expr of body.slice(1)) {
    if (b.getExpressionId(expr) !== b.LocalSetId) return 0;
    const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
    const add = binary(set.value, b.AddInt32);
    if (set.isTee || !add || local(add.left) !== set.index || !constant(add.right, 16) ||
        !pending.delete(set.index)) return 0;
  }
  const i = m.i32;
  const get = (index: number) => m.local.get(index, b.i32);
  const wide = (index: number) => m.i64.extend_u(get(index));
  const span = () => m.i64.shl(wide(count), m.i64.const(4));
  const end = (index: number) => m.i64.add(wide(index), span());
  const limit = () => m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16));
  const valid = i.and(i.and(m.i64.le_u(end(src), limit()), m.i64.le_u(end(dst), limit())),
    i.or(m.i64.le_u(end(src), wide(dst)), m.i64.le_u(end(dst), wide(src))));
  const size = i.and(i.ge_u(get(count), i.const(4096)), i.lt_u(get(count), i.const(0x10000000)));
  const tested = raw._BinaryenFunctionAddVar(func, b.i32);
  const fill = raw._BinaryenFunctionAddVar(func, b.i32);
  const pattern = raw._BinaryenFunctionAddVar(func, b.v128);
  const first = raw._BinaryenFunctionAddVar(func, b.v128);
  const bytes = () => i.shl(get(tested), i.const(4));
  const source = () => i.add(get(src), bytes());
  const read = (address: number, offset: number) => m.v128.load(offset, load.align, address);
  const width = 8;
  const stop = label + "-end";
  function scan(name: string, mapped: boolean) {
    const end = name + "-stop";
    const misses = Array.from({ length: width }, (_, index) => {
      const input = read(source(), 16 * index);
      return mapped ? m.v128.xor(fixedPointResult(m, map!, input), m.local.get(pattern, b.v128)) :
        m.v128.xor(input, m.local.get(first, b.v128));
    });
    return m.block(end, [m.loop(name, m.block(null, [
      m.br(end, i.lt_u(i.sub(get(count), get(tested)), i.const(width))),
      m.br(end, m.v128.any_true(misses.reduce((left, right) => m.v128.or(left, right)))),
      m.local.set(tested, i.add(get(tested), i.const(width))),
      m.br(name),
    ]))]);
  }
  const firstResult = raw._BinaryenFunctionAddVar(func, b.v128);
  return m.if(m.if(size, valid, i.const(0)), m.block(null, [
    m.local.set(first, read(get(src), 0)),
    m.local.set(firstResult, fixedPointResult(m, map, m.local.get(first, b.v128))),
    m.local.set(fill, m.i8x16.extract_lane_u(m.local.get(firstResult, b.v128), 0)),
    m.local.set(pattern, m.i8x16.splat(get(fill))),
    m.local.set(tested, i.const(0)),
    m.block(stop, [
      m.br(stop, m.v128.any_true(m.v128.xor(m.local.get(firstResult, b.v128), m.local.get(pattern, b.v128)))),
      // Repeated input vectors prove uniform output without redoing the map.
      // Check the mapped values once the inputs stop matching the first vector.
      scan(label + "-repeat", false),
      scan(label, true),
    ]),
    m.if(i.ge_u(get(tested), i.const(64)), m.block(null, [
      m.memory.fill(get(dst), get(fill), bytes()),
      m.local.set(dst, i.add(get(dst), bytes())),
      m.local.set(src, i.add(get(src), bytes())),
      m.local.set(count, i.sub(get(count), get(tested))),
    ])),
  ]));
}

const zeroCopyOperations = new Set([
  b.AddVecI8x16, b.AddVecI16x8, b.AddVecI32x4, b.AddVecI64x2,
  b.SubVecI8x16, b.SubVecI16x8, b.SubVecI32x4, b.SubVecI64x2,
  b.AddSatSVecI8x16, b.AddSatUVecI8x16, b.AddSatSVecI16x8, b.AddSatUVecI16x8,
  b.SubSatSVecI8x16, b.SubSatUVecI8x16, b.SubSatSVecI16x8, b.SubSatUVecI16x8,
  b.OrVec128, b.XorVec128, b.AndNotVec128,
]);

type ResumableScan = {
  label: string;
  count: number;
  cursors: readonly number[];
  input: number;
  store: number;
  dirty: (address: () => number) => number;
  sampleGate?: (address: () => number) => number;
  copy?: (bytes: number) => number;
};

/** Once the caller has proved the spans, move between neutral runs and dense groups. */
function resumableScan(m: b.Module, func: number, scan: ResumableScan): number {
  const { label, count, cursors, input, store, dirty, sampleGate, copy } = scan;
  const i = m.i32;
  const get = (index: number) => m.local.get(index, b.i32);
  const tested = raw._BinaryenFunctionAddVar(func, b.i32);
  const streak = raw._BinaryenFunctionAddVar(func, b.i32);
  const step = raw._BinaryenFunctionAddVar(func, b.i32);
  const width = 8;
  const bytes = (blocks: number) => i.shl(blocks, i.const(4));
  const address = () => i.add(get(input), bytes(get(tested)));
  const advance = (blocks: () => number) => [
    ...cursors.map(cursor => m.local.set(cursor, i.add(get(cursor), bytes(blocks())))),
    m.local.set(count, i.sub(get(count), blocks())),
  ];
  const admitted = label + "-admitted", sample = label + "-sample", dense = label + "-dense";
  const scanLabel = label + "-scan", active = label + "-active", exit = label + "-end";
  const scanRun = m.block(active, [m.loop(scanLabel, m.block(null, [
    m.br(active, i.lt_u(i.sub(get(count), get(tested)), i.const(width))),
    m.br(active, dirty(address)),
    m.local.set(tested, i.add(get(tested), i.const(width))),
    m.br(scanLabel),
  ]))]);
  const update = Array.from({ length: width }, (_, j) => new StreamOffsets(m, j * 16).copy(store));
  const sampleNeutral = sampleGate
    ? m.if(sampleGate(address), i.eqz(dirty(address)), i.const(0))
    : i.eqz(dirty(address));
  const more = () => i.ge_u(get(count), i.const(width));
  return m.block(exit, [
    // The samples only select a schedule. Every skipped vector is checked.
    m.local.set(step, i.and(i.shr_u(get(count), i.const(3)), i.const(-width))),
    m.local.set(tested, i.const(0)),
    m.block(admitted, [m.loop(sample, m.block(null, [
      m.br(admitted, sampleNeutral),
      m.br(sample, i.lt_u(m.local.tee(tested, i.add(get(tested), get(step)), b.i32),
        i.shl(get(step), i.const(3)))),
    ])), m.br(exit)]),
    m.loop(label, m.block(null, [
      m.local.set(tested, i.const(0)),
      scanRun,
      m.if(get(tested), m.block(null, [
        ...(copy ? [copy(bytes(get(tested)))] : []),
        ...advance(() => get(tested)),
      ])),
      m.br(exit, i.eqz(more())),
      // After a neutral run, check again after the first active group.
      // Otherwise amortize the next scan over 4 KiB of ordinary work.
      m.local.set(streak, m.select(get(tested), i.const(1), i.const(32))),
      m.loop(dense, m.block(null, [
        ...update,
        ...advance(() => i.const(width)),
        m.br(dense, i.and(more(), i.ne(m.local.tee(streak, i.sub(get(streak), i.const(1)), b.i32), i.const(0)))),
      ])),
      m.br(label, more()),
    ])),
  ]);
}

const absoluteWidth = new Map([
  [b.AbsVecI8x16, 1], [b.AbsVecI16x8, 2], [b.AbsVecI32x4, 4], [b.AbsVecI64x2, 8],
  [b.AbsVecF32x4, 4], [b.AbsVecF64x2, 8],
]);
const clampComparison = new Map<number, [extremum: number, compare: number]>();
for (const [min, max, greater, less] of [
  [b.MinSVecI8x16, b.MaxSVecI8x16, b.GtSVecI8x16, b.LtSVecI8x16],
  [b.MinUVecI8x16, b.MaxUVecI8x16, b.GtUVecI8x16, b.LtUVecI8x16],
  [b.MinSVecI16x8, b.MaxSVecI16x8, b.GtSVecI16x8, b.LtSVecI16x8],
  [b.MinUVecI16x8, b.MaxUVecI16x8, b.GtUVecI16x8, b.LtUVecI16x8],
  [b.MinSVecI32x4, b.MaxSVecI32x4, b.GtSVecI32x4, b.LtSVecI32x4],
  [b.MinUVecI32x4, b.MaxUVecI32x4, b.GtUVecI32x4, b.LtUVecI32x4],
]) {
  clampComparison.set(min, [max, greater]);
  clampComparison.set(max, [min, less]);
}

type FixedRun = { load: b.LoadInfo; input: number } &
  ({ kind: "mask"; mask: number[]; ones: boolean } |
   { kind: "clamp"; extremum: number; compare: number; bound: number } |
   { kind: "binary-bytes" });

function fixedLiteral(m: b.Module, expr: number): number[] | undefined {
  const node = b.getExpressionInfo(immutableConstantInput(m, expr));
  if (node.id === b.ConstId) {
    const value = (node as b.ConstInfo).value;
    if (Array.isArray(value)) return value;
  }
  const splat = node as b.UnaryInfo;
  if (splat.id === b.UnaryId && splat.op === b.SplatVecI64x2) {
    const scalar = b.getExpressionInfo(immutableConstantInput(m, splat.value)) as b.ConstInfo;
    const bits: unknown = scalar.value;
    if (scalar.id === b.ConstId && typeof bits === "bigint")
      return Array.from({ length: 16 }, (_, byte) => Number((bits >> BigInt((byte % 8) * 8)) & 255n));
  }
  for (const width of [8, 16, 32] as const) {
    const value = integerSplat(m, expr, width);
    if (value !== undefined) return Array.from({ length: 16 }, (_, byte) => value >>> ((byte * 8) % width) & 255);
  }
  return undefined;
}

function fixedRun(m: b.Module, expr: number): FixedRun | undefined {
  const read = (expr: number) => {
    const load = b.getExpressionInfo(expr) as b.LoadInfo;
    const input = load.id === b.LoadId && load.type === b.v128 && load.bytes === 16 && !load.isAtomic && !load.offset
      ? local(load.ptr) : undefined;
    return input === undefined ? undefined : { load, input };
  };
  const value = b.getExpressionInfo(expr);
  if (value.id === b.UnaryId) {
    const unary = value as b.UnaryInfo;
    const width = absoluteWidth.get(unary.op);
    const source = width && read(unary.value);
    if (width && source) return {
      ...source, kind: "mask",
      mask: Array.from({ length: 16 }, (_, byte) => (byte + 1) % width === 0 ? 128 : 0), ones: false,
    };
  }
  if (value.id === b.BinaryId) {
    const { op, left, right } = value as b.BinaryInfo;
    const first = read(left);
    const source = first ?? (op !== b.AndNotVec128 ? read(right) : undefined);
    if (source) {
      const operand = first ? right : left;
      const literal = fixedLiteral(m, operand);
      if (literal) {
        const comparison = clampComparison.get(op);
        if (comparison !== undefined) return {
          ...source, kind: "clamp", extremum: comparison[0], compare: comparison[1], bound: operand,
        };
        if (op === b.AndVec128 || op === b.AndNotVec128 || op === b.OrVec128) return {
          ...source, kind: "mask", mask: op === b.AndVec128 ? literal.map(byte => byte ^ 255) : literal,
          ones: op === b.OrVec128,
        };
      }
    }
  }
  const map = fixedPointMap(m, expr);
  const source = map && read(map.input);
  if (!map || !source) return;
  if (map.test === "saturated") return { ...source, kind: "mask", mask: Array(16).fill(255), ones: true };
  if (map.test !== "compare") return;
  const selected = (value: number): boolean | undefined => {
    const left = map.inputOnLeft ? value : map.constant;
    const right = map.inputOnLeft ? map.constant : value;
    switch (map.op) {
      case b.GtUVecI8x16: return left > right;
      case b.GeUVecI8x16: return left >= right;
      case b.LtUVecI8x16: return left < right;
      case b.LeUVecI8x16: return left <= right;
    }
    return undefined;
  };
  // A comparison writes all zeroes or all ones. Only these endpoints can be fixed.
  const zero = selected(0) === false, ones = selected(255) === true;
  if (zero && ones) return { ...source, kind: "binary-bytes" };
  if (zero || ones) return { ...source, kind: "mask", mask: Array(16).fill(255), ones };
  return undefined;
}

function fixedRunReduce(words: number[], combine: (left: number, right: number) => number): number {
  // Divide the group into independent streams to shorten the dependency chain.
  // Each group has a power-of-two width, and the caller has checked the full span.
  for (let width = words.length; width > 1; width >>= 1) {
    for (let i = 0; i < width / 2; i++) words[i] = combine(words[2 * i], words[2 * i + 1]);
  }
  return words[0];
}

/** Bypass writes to exact aliases when the existing bytes already equal the mapped result. */
export function resumeFixedPoint(m: b.Module, func: number, body: number[], count: number, saved: number, label: string): number {
  if (!m.hasMemory() || m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes) ||
      m.getMemoryInfo().shared || (body.length !== 2 && body.length !== 3) || b.getExpressionId(body[0]) !== b.StoreId) return 0;
  const store = b.getExpressionInfo(body[0]) as b.StoreInfo;
  const dst = local(store.ptr);
  if (dst === undefined || store.bytes !== 16 || store.offset || store.isAtomic) return 0;
  const map = fixedRun(m, store.value);
  if (!map) return 0;
  const cursors = dst === map.input ? [dst] : [dst, map.input];
  const pending = new Set(cursors);
  if (body.length !== cursors.length + 1 || pending.has(count) || pending.has(saved)) return 0;
  for (const expr of body.slice(1)) {
    if (b.getExpressionId(expr) !== b.LocalSetId) return 0;
    const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
    const add = binary(set.value, b.AddInt32);
    if (set.isTee || !add || local(add.left) !== set.index || !constant(add.right, 16) ||
        !pending.delete(set.index)) return 0;
  }
  const i = m.i32, l = m.i64;
  const get = (index: number) => m.local.get(index, b.i32);
  const size = i.and(i.ge_u(get(count), i.const(4096)), i.lt_u(get(count), i.const(0x10000000)));
  const valid = l.le_u(l.add(l.extend_u(get(dst)), l.shl(l.extend_u(get(count)), l.const(4))),
    l.shl(l.extend_u(m.memory.size()), l.const(16)));
  const equal = dst === map.input ? size : i.and(size, i.eq(get(dst), get(map.input)));
  const test = (address: () => number, width: number) => {
    const words = Array.from({ length: width }, (_, j) => m.v128.load(j * 16, map.load.align, address()));
    if (map.kind === "clamp") {
      // If even the most extreme lane is in range, every lane at that position is in range.
      const extreme = fixedRunReduce(words,
        (left, right) => raw._BinaryenBinary(m.ptr, map.extremum, left, right));
      return m.v128.any_true(raw._BinaryenBinary(m.ptr, map.compare, extreme, m.copyExpression(map.bound)));
    }
    if (map.kind === "binary-bytes") {
      // Adjacent bits differ somewhere in every byte except 00 and ff.
      // Clear each byte's low bit so a shift never compares two different lanes.
      const bits = raw._BinaryenFunctionAddVar(func, b.v128);
      const different = words.map(word => m.v128.xor(m.i64x2.shl(m.local.tee(bits, word, b.v128), i.const(1)),
        m.local.get(bits, b.v128)));
      return m.v128.any_true(m.v128.and(fixedRunReduce(different, m.v128.or), m.v128.const(Array(16).fill(254))));
    }
    const present = map.ones ? m.v128.not(fixedRunReduce(words, m.v128.and)) : fixedRunReduce(words, m.v128.or);
    return m.v128.any_true(m.v128.and(present, m.v128.const(map.mask)));
  };
  const sampleGate = map.kind === "clamp" ? (address: () => number) => i.eqz(test(address, 1)) :
    (address: () => number) => {
      const word = l.load(0, Math.min(map.load.align, 8), address());
      if (map.kind === "binary-bytes") {
        const bits = raw._BinaryenFunctionAddVar(func, b.i64);
        const mask = l.const(0xfefefefefefefefen);
        return l.eqz(l.and(l.xor(l.shl(m.local.tee(bits, word, b.i64), l.const(1)), m.local.get(bits, b.i64)), mask));
      }
      const mask = new DataView(Uint8Array.from(map.mask).buffer).getBigInt64(0, true);
      return l.eqz(l.and(map.ones ? l.xor(word, l.const(-1)) : word, l.const(mask)));
    };
  return m.if(m.if(equal, valid, i.const(0)), resumableScan(m, func, {
    label, count, cursors, input: map.input, store: body[0], dirty: address => test(address, 8), sampleGate,
  }));
}

/** Copy the unchanged spans of a sparse out-of-place map and hand dense input back. */
export function copyNeutralRuns(m: b.Module, func: number, body: number[], count: number, saved: number,
  label: string, mode: "simd" | "mixed" | "resume" | "resume-mixed" | "in-place"): number {
  if (!m.hasMemory() || !(m.getFeatures() & b.Features.BulkMemory) ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes) ||
      m.getMemoryInfo().shared || body.length !== 4 || b.getExpressionId(body[0]) !== b.StoreId) return 0;
  const store = b.getExpressionInfo(body[0]) as b.StoreInfo;
  const dst = local(store.ptr);
  if (dst === undefined || store.bytes !== 16 || store.offset || store.isAtomic ||
      b.getExpressionId(store.value) !== b.BinaryId) return 0;
  const { op, left, right } = b.getExpressionInfo(store.value) as b.BinaryInfo;
  if (!zeroCopyOperations.has(op)) return 0;
  const source = (expr: number) => {
    const load = b.getExpressionInfo(expr) as b.LoadInfo;
    return load.id === b.LoadId && load.type === b.v128 && load.bytes === 16 && !load.offset && !load.isAtomic
      ? local(load.ptr) : undefined;
  };
  const src = source(left), delta = source(right);
  if (src === undefined || delta === undefined) return 0;
  const cursors = [dst, src, delta];
  const pending = new Set(cursors);
  if (pending.size !== 3 || pending.has(count) || pending.has(saved)) return 0;
  for (const expr of body.slice(1)) {
    if (b.getExpressionId(expr) !== b.LocalSetId) return 0;
    const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
    const add = binary(set.value, b.AddInt32);
    if (set.isTee || !add || local(add.left) !== set.index || !constant(add.right, 16) ||
        !pending.delete(set.index)) return 0;
  }

  const i = m.i32, l = m.i64;
  const inPlace = mode === "in-place";
  const resumable = inPlace || mode === "resume" || mode === "resume-mixed";
  const get = (index: number) => m.local.get(index, b.i32);
  const wide = (index: number) => l.extend_u(get(index));
  const span = () => l.shl(wide(count), l.const(4));
  const end = (index: number) => l.add(wide(index), span());
  const limit = () => l.shl(l.extend_u(m.memory.size()), l.const(16));
  const disjoint = (input: number) => i.or(l.le_u(end(dst), wide(input)), l.le_u(end(input), wide(dst)));
  const baseSafe = inPlace ? i.const(1) :
    resumable ? i.or(i.eq(get(dst), get(src)), disjoint(src)) : disjoint(src);
  const valid = [...cursors.map(cursor => l.le_u(end(cursor), limit())), baseSafe, disjoint(delta),
    i.ne(get(src), get(delta))].reduce((a, value) => i.and(a, value));
  const size = i.and(i.ge_u(get(count), i.const(4096)), i.lt_u(get(count), i.const(0x10000000)));
  const width = 8;
  const bytes = (blocks: number) => i.shl(blocks, i.const(4));
  const vectors = mode === "mixed" || mode === "resume-mixed" ? 4 : width;
  function changed(address: () => number): number {
    const lanes = Array.from({ length: vectors }, (_, j) => m.v128.load(j * 16, 1, address()));
    const vector = anyChanged(m, lanes, false);
    if (vectors === width) return vector;
    const words = Array.from({ length: 2 * (width - vectors) }, (_, j) => l.load(vectors * 16 + j * 8, 1, address()));
    return i.or(vector, l.ne(words.reduce((a, word) => l.or(a, word)), l.const(0)));
  }
  if (resumable) {
    const eligible = inPlace ? i.and(size, i.eq(get(dst), get(src))) : size;
    return m.if(m.if(eligible, valid, i.const(0)), resumableScan(m, func, {
      label, count, cursors, input: delta, store: body[0], dirty: changed,
      sampleGate: inPlace ? address => l.eq(l.load(0, 1, address()), l.const(0)) : undefined,
      copy: inPlace ? undefined : length =>
        m.if(i.ne(get(dst), get(src)), m.memory.copy(get(dst), get(src), length)),
    }));
  }

  const tested = raw._BinaryenFunctionAddVar(func, b.i32);
  const streak = raw._BinaryenFunctionAddVar(func, b.i32);
  const advance = (blocks: () => number) => [
    ...cursors.map(cursor => m.local.set(cursor, i.add(get(cursor), bytes(blocks())))),
    m.local.set(count, i.sub(get(count), blocks())),
  ];
  const address = () => i.add(get(delta), bytes(get(tested)));
  const scan = label + "-scan", active = label + "-active", exit = label + "-end";
  const scanRun = m.block(active, [m.loop(scan, m.block(null, [
    m.br(active, i.lt_u(i.sub(get(count), get(tested)), i.const(width))),
    m.br(active, changed(address)),
    m.local.set(tested, i.add(get(tested), i.const(width))),
    m.br(scan),
  ]))]);
  const update = Array.from({ length: width }, (_, j) => new StreamOffsets(m, j * 16).copy(body[0]));
  return m.if(m.if(size, valid, i.const(0)), m.block(exit, [
    m.br(exit, m.v128.any_true(m.v128.load(0, 1, get(delta)))),
    m.local.set(streak, i.const(0)),
    m.loop(label, m.block(null, [
      m.local.set(tested, i.const(0)),
      scanRun,
      // Enter the sparse path only after finding a run of at least 1 KiB.
      m.br(exit, i.and(i.lt_u(get(tested), i.const(64)), i.eqz(get(streak)))),
      m.if(get(tested), m.block(null, [
        m.memory.copy(get(dst), get(src), bytes(get(tested))),
        ...advance(() => get(tested)),
        m.local.set(streak, i.const(0)),
      ])),
      m.br(exit, i.lt_u(get(count), i.const(width))),
      ...update,
      ...advance(() => i.const(width)),
      // Hand off after two active groups with no neutral group between them.
      m.br(label, i.lt_u(m.local.tee(streak, i.add(get(streak), i.const(1)), b.i32), i.const(2))),
    ])),
  ]));
}

function anyChanged(m: b.Module, values: number[], allOnes: boolean, fixed?: FixedPointMap): number {
  if (allOnes) {
    // All ones leaves AND unchanged and marks a fully saturated byte group.
    return m.v128.any_true(m.v128.not(values.reduce((a, b) => m.v128.and(a, b))));
  }
  let combined = values.reduce((a, b) => m.v128.or(a, b));
  if (fixed?.test === "abs8" || fixed?.test === "abs16") {
    const sign = m.v128.const(Array.from({ length: 16 }, (_, i) => fixed.test === "abs8" || i % 2 ? 128 : 0));
    combined = m.v128.and(combined, sign);
  }
  return m.v128.any_true(combined);
}

function sparseOperands(m: b.Module, expr: number, update: SparseUpdate) {
  const value = b.getExpressionInfo(expr) as b.BinaryInfo;
  const original = value[update.side];
  const delta = update.side === "left" ? value.right : value.left;
  if (!update.nested) return { op: value.op, original, delta };
  // Reassociate only the guarded path. The original order controls which
  // read and preceding store can be observed if a source traps.
  const inner = b.getExpressionInfo(original) as b.BinaryInfo;
  const other = update.nested === "left" ? inner.right : inner.left;
  return { op: value.op, original: inner[update.nested], delta: m.v128.xor(other, delta) };
}

function sparseUpdate(expr: number, dst: number, dynamicAlias: boolean, average: boolean): SparseUpdate | undefined {
  const value = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (value.id !== b.BinaryId) return;
  const eitherOperand = average || [b.AndVec128, b.OrVec128, b.XorVec128, b.AddVecI8x16, b.AddVecI16x8, b.AddVecI32x4, b.AddVecI64x2,
    b.AddSatSVecI8x16, b.AddSatUVecI8x16, b.AddSatSVecI16x8, b.AddSatUVecI16x8].includes(value.op);
  const leftOperand = [b.AndNotVec128, b.SubVecI8x16, b.SubVecI16x8, b.SubVecI32x4, b.SubVecI64x2,
    b.SubSatSVecI8x16, b.SubSatUVecI8x16, b.SubSatSVecI16x8, b.SubSatUVecI16x8].includes(value.op);
  if (!eitherOperand && !leftOperand) return;
  const source = (expr: number) => {
    const load = b.getExpressionInfo(expr) as b.LoadInfo;
    return load.id === b.LoadId && !load.offset ? localIndex(load.ptr) : undefined;
  };
  const left = source(value.left);
  const right = source(value.right);
  if (average) return left !== undefined && right !== undefined
    ? { side: "left", alias: { destination: left, delta: right, either: true } } : undefined;
  if (left === dst) return { side: "left" };
  if (eitherOperand && right === dst) return { side: "right" };
  if (value.op === b.XorVec128) {
    for (const side of ["left", "right"] as const) {
      const inner = b.getExpressionInfo(value[side]) as b.BinaryInfo;
      if (inner.id !== b.BinaryId || inner.op !== b.XorVec128) continue;
      if (source(inner.left) === dst) return { side, nested: "left" };
      if (source(inner.right) === dst) return { side, nested: "right" };
    }
  }
  if (dynamicAlias && left !== undefined && right !== undefined)
    return { side: "left", alias: { destination: left, delta: right, either: eitherOperand } };
  return undefined;
}

function bitwiseLoads(expr: number, xorOnly = false): number {
  const info = b.getExpressionInfo(expr);
  if (info.id === b.LoadId) return ((info as b.LoadInfo).offset >>> 0) <= 0xfffffff7 ? 1 : 0;
  const n = info as b.BinaryInfo;
  if (info.id !== b.BinaryId || (xorOnly ? n.op !== b.XorVec128 :
      ![b.AndVec128, b.OrVec128, b.XorVec128, b.AndNotVec128].includes(n.op)))
    return 0;
  const left = bitwiseLoads(n.left, xorOnly);
  const right = bitwiseLoads(n.right, xorOnly);
  return left && right ? left + right : 0;
}

function bitwiseWord(m: b.Module, expr: number, offset: number): number {
  const n = b.getExpressionInfo(expr);
  if (n.id === b.LoadId) {
    const load = n as b.LoadInfo;
    return m.i64.load(load.offset + offset, Math.min(load.align, 8), m.copyExpression(load.ptr));
  }
  const op = n as b.BinaryInfo;
  const left = bitwiseWord(m, op.left, offset);
  const right = bitwiseWord(m, op.right, offset);
  switch (op.op) {
    case b.AndVec128: return m.i64.and(left, right);
    case b.OrVec128: return m.i64.or(left, right);
    case b.XorVec128: return m.i64.xor(left, right);
    default: return m.i64.and(left, m.i64.xor(right, m.i64.const(-1)));
  }
}

function localIndex(expr: number): number | undefined {
  const n = b.getExpressionInfo(expr) as b.LocalGetInfo;
  return n.id === b.LocalGetId ? n.index : undefined;
}
