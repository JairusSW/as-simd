import { ExpressionRewriter } from "./visitor.js";
export declare class VectorMapFusion extends ExpressionRewriter {
    rewrites: number;
    protected rewrite(expr: number): number;
    private fuse;
}
