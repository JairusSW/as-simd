import { ExpressionRewriter } from "./visitor.js";
export declare class VectorMapFusion extends ExpressionRewriter {
    rewrites: number;
    scanRewrites: number;
    private readonly scanSchedule;
    private readonly reductionSchedule;
    private readonly statisticsSchedule;
    private readonly packCounts;
    private readonly extraReductions;
    protected rewrite(expr: number): number;
    private fuseScans;
    private batchScans;
    private fuse;
}
