import binaryen from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class SparseCounts extends ExpressionRewriter {
    replacements: number;
    readonly changedFunctions: Set<number>;
    private words;
    private readonly expandBlocks;
    protected rewrite(expr: number): number;
    private expand;
}
export declare function optimizeSparseFunctions(module: binaryen.Module): number;
