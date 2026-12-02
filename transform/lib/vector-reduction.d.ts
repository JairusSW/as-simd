import b from "assemblyscript/binaryen";
export declare class VectorReductionRewriter {
    private readonly module;
    private readonly fuseDots;
    constructor(module: b.Module);
    rewrite(expr: number): number;
}
