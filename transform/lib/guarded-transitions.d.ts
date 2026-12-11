import { ExpressionRewriter } from "./visitor.js";
export declare class GuardedTransitions extends ExpressionRewriter {
    rewrites: number;
    protected rewrite(expr: number): number;
}
