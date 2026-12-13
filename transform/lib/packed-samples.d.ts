import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class PackedSamples extends ExpressionRewriter {
    private readonly moreWidths;
    rewrites: number;
    constructor(module: b.Module, moreWidths?: boolean);
    protected rewrite(expr: number): number;
    private packWidth;
}
