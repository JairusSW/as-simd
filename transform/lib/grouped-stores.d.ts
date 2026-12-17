import b from "assemblyscript/binaryen";
import { type ShiftedLaneStream } from "./shifted-lane-stream.js";
import { ExpressionRewriter } from "./visitor.js";
export declare class HoistVectorLoads extends ExpressionRewriter {
    private readonly func;
    private readonly stage?;
    private readonly inputSlots?;
    private readonly firstOnly;
    readonly loads: number[];
    readonly roots: number[];
    constructor(module: b.Module, func: number, stage?: ((op: number) => boolean) | undefined, inputSlots?: readonly number[] | undefined, firstOnly?: boolean);
    schedule(expr: number): number;
    protected rewrite(expr: number): number;
}
export declare function groupVectorStores(m: b.Module, func: number, body: number[], count: number, savedCount: number, label: string, factor: number | "auto", kind: "all" | "ordered" | "ordered-bitwise" | "ordered-relative" | "ordered-cursor" | "ordered-cursor-relative" | "i16-pair" | "bitwise" | "loads" | "loads-desc" | "bitwise-loads-desc" | "tiles" | "tiles-desc" | "pipeline" | "pipeline-desc" | "pipeline-compact" | "float-stages" | "float-edges" | "pairs" | "pairs-desc" | "pairs-mixed" | "mixed" | "gp" | "interleaved-words" | "locals" | "locals-desc" | "locals-end-desc" | "end-index" | "end-pairs" | "end-pairs-desc" | "end-tiles-desc" | "end-pipeline" | "end-result-pipeline" | "end-late-loads" | "end-quad-loads" | "disjoint-tiles" | "reverse-tiles" | "wide32" | "wide64" | "fold-bitwise" | "fold-end-index" | "fold-pipeline" | "fold-end-pipeline" | "fold-tiled" | "sparse-update" | "adaptive-sparse" | "resumable-sparse" | "neutral-pcm" | "neutral-update" | "fixed-point", copyAt: (expression: number, offsets: Map<number, number>, index: number) => number, selection?: "i16-pair" | "bitwise-pair" | "paired-binary" | "cursor-parity" | "forward-overlap" | "single-input" | "f32-root" | "f64-edges" | "rotate-mixer" | "average-control" | "average2" | "average4" | "masked-blend" | "masked-exact-blend" | "i64-product-gp" | "i64-product-mixed" | "i64-product-auto" | "seed-serial" | "seed-vector" | "seed-ahead" | "seed-words" | "masked-mixer-vector" | "masked-mixer-words" | "masked-mixer-control" | "masked-mixer-all-vector" | "masked-mixer-all-words" | "masked-mixer-split" | "masked-mixer-parallel" | "masked-mixer-split-parallel", maxBlocks?: number, minBlocksOverride?: number, shiftedStream?: ShiftedLaneStream, alignedStore?: boolean): number;
export declare function uniformOutputPrefix(m: b.Module, func: number, body: number[], count: number, saved: number, label: string): number;
export declare function resumeFixedPoint(m: b.Module, func: number, body: number[], count: number, saved: number, label: string): number;
export declare function copyNeutralRuns(m: b.Module, func: number, body: number[], count: number, saved: number, label: string, mode: "simd" | "mixed" | "resume" | "resume-mixed" | "in-place"): number;
