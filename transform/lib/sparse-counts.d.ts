import { ExpressionRewriter } from "./visitor.js";
export declare class SparseCounts extends ExpressionRewriter {
    replacements: number;
    private words;
    private readonly expandBlocks;
    protected rewrite(expr: number): number;
    private expand;
}
