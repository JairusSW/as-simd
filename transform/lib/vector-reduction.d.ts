import b from "assemblyscript/binaryen";
export declare class VectorReductionRewriter {
    private readonly module;
    private readonly fuseDots;
    constructor(module: b.Module);
    fuseExtremum(expr: number): number;
    rewrite(expr: number): number;
}
