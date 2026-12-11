import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class VectorMapFusion extends ExpressionRewriter {
    rewrites: number;
    scanRewrites: number;
    private readonly scanSchedule;
    private readonly parallelOutputs;
    private readonly reductionSchedule;
    private readonly statisticsSchedule;
    private readonly packCounts;
    private readonly extraReductions;
    constructor(module: b.Module, tuneScans?: boolean);
    protected rewrite(expr: number): number;
    private fuseOutputs;
    private fuseScans;
    private batchScans;
    private fuse;
}
