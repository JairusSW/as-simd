import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class PackedByteStores extends ExpressionRewriter {
    private readonly foldAccumulates;
    rewrites: number;
    readonly rewrittenFunctions: Set<number>;
    constructor(m: b.Module, foldAccumulates?: boolean);
    protected rewrite(expr: number): number;
}
