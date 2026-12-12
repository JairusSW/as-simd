import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class VectorMapFusion extends ExpressionRewriter {
    rewrites: number;
    scanRewrites: number;
    private readonly scanSchedule;
    private readonly outputSchedule;
    private readonly reductionSchedule;
    private readonly batchByteCounts;
    private readonly batchByteSums;
    private readonly packCounts;
    private readonly extraReductions;
    private temporaryReadCounts?;
    runFunction(func: number): void;
    private readonly closeTemporaries;
    private readonly forwardSchedule?;
    private readonly forwardAliases?;
    private readonly forwardReduction?;
    private readonly tunedForwardReduction;
    constructor(module: b.Module, speedBuild?: boolean);
    protected rewrite(expr: number): number;
    private selectWordSchedule;
    private forwardedStatistics;
    private followingReductions;
    private fuseOutputs;
    private fuseScans;
    private batchScans;
    private fuse;
}
