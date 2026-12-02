import b from "assemblyscript/binaryen";
export declare class VectorReductionRewriter {
    private readonly module;
    constructor(module: b.Module);
    rewrite(expr: number): number;
}
