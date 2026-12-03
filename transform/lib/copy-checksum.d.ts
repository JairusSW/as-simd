import { ExpressionRewriter } from "./visitor.js";
export declare class CopyChecksums extends ExpressionRewriter {
    private readonly copies;
    protected rewrite(expr: number): number;
    private specialize;
}
