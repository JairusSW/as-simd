import { ExpressionRewriter } from "./visitor.js";
export declare class VectorMapFusion extends ExpressionRewriter {
    rewrites: number;
    private readonly reductionSchedule;
    private readonly extraReductions;
    protected rewrite(expr: number): number;
    private fuse;
}
