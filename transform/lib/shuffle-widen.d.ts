import { ExpressionRewriter } from "./visitor.js";
export declare class ShuffleWidener extends ExpressionRewriter {
    rewrites: number;
    private readonly zeros;
    protected rewrite(expr: number): number;
}
export declare class UpperLaneInterleaver extends ExpressionRewriter {
    rewrites: number;
    protected rewrite(expr: number): number;
}
