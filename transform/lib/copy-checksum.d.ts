import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class CopyChecksums extends ExpressionRewriter {
    private readonly allowBulk;
    rewrites: number;
    private readonly copies;
    constructor(module: b.Module, allowBulk?: boolean);
    protected rewrite(expr: number): number;
    private specialize;
}
