import { ExpressionRewriter } from "./visitor.js";
export declare class VectorLoopUnroller extends ExpressionRewriter {
    protected rewrite(expr: number): number;
}
