import b from "assemblyscript/binaryen";
export declare class VectorLoopUnroller {
    private readonly module;
    private readonly reverseBulk;
    private readonly forwardPatterns;
    private readonly reversePatterns;
    constructor(module: b.Module, speedBuild?: boolean);
    rewrite(expr: number, func: number, tail?: boolean, grouped?: boolean, reuseWindows?: boolean, endIndex?: boolean, sparse?: boolean, align?: boolean): number;
}
