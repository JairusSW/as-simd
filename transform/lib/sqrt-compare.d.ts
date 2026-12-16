import { ExpressionRewriter } from "./visitor.js";
export declare class SqrtComparisons extends ExpressionRewriter {
    private readonly bounds;
    rewrites: number;
    protected rewrite(expr: number): number;
    private cutoff;
    lower(expr: number, func: number): number;
}
