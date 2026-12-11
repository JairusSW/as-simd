import { ExpressionRewriter } from "./visitor.js";
export declare class VectorMapFusion extends ExpressionRewriter {
    rewrites: number;
    private readonly reductionSchedule;
    protected rewrite(expr: number): number;
    private fuse;
}
