import b from "assemblyscript/binaryen";
export declare class VectorLoopUnroller {
    private readonly module;
    private readonly reverseBulk;
    private readonly forwardPatterns;
    private readonly reversePatterns;
    private readonly equalInputs;
    constructor(module: b.Module, speedBuild?: boolean);
    rewrite(expr: number, func: number): number;
    private rewriteLoop;
}
