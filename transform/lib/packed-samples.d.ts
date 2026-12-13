import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class PackedSamples extends ExpressionRewriter {
    private readonly schedule;
    rewrites: number;
    constructor(module: b.Module, schedule: string);
    protected rewrite(expr: number): number;
    private packWords;
    private packWidth;
}
