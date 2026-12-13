import { ExpressionRewriter } from "./visitor.js";
export declare class WordByteReduction extends ExpressionRewriter {
    rewrites: number;
    protected rewrite(expr: number): number;
    private fold;
}
