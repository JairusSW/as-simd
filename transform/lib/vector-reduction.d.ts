import { ExpressionRewriter } from "./visitor.js";
export declare class VectorReductionRewriter extends ExpressionRewriter {
    protected rewrite(expr: number): number;
}
