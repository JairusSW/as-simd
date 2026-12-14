import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class RecordEqualityBatches extends ExpressionRewriter {
    private readonly width;
    rewrites: number;
    constructor(module: b.Module, width: number);
    protected rewrite(expr: number): number;
}
export declare class VectorLoopUnroller {
    private readonly module;
    private readonly speedBuild;
    private readonly reverseBulk;
    private readonly forwardPatterns;
    private readonly reversePatterns;
    private readonly equalInputs;
    private readonly outlineTail;
    private readonly recordCount?;
    constructor(module: b.Module, speedBuild?: boolean);
    rewrite(expr: number, func: number): number;
    private singleLoopBody;
    private outlineOrderedTail;
    private rewriteLoop;
}
