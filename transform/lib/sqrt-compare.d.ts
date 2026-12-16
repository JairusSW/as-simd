import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class SqrtComparisons extends ExpressionRewriter {
    private readonly vectorOnly;
    private readonly bounds;
    rewrites: number;
    constructor(module: b.Module, vectorOnly?: boolean);
    protected rewrite(expr: number): number;
    private cutoff;
    lower(expr: number, func: number): number;
}
