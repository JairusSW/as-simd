import b from "binaryen";
export declare class VectorLoopUnroller {
    private readonly module;
    constructor(module: b.Module);
    rewrite(expr: number): number;
}
