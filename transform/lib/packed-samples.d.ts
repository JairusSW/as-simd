import { ExpressionRewriter } from "./visitor.js";
export declare class PackedSamples extends ExpressionRewriter {
    rewrites: number;
    protected rewrite(expr: number): number;
}
