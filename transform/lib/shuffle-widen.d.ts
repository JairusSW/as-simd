import { ExpressionRewriter } from "./visitor.js";
export declare class ShuffleWidener extends ExpressionRewriter {
    rewrites: number;
    private readonly zeros;
    protected rewrite(expr: number): number;
}
