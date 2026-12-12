import b from "assemblyscript/binaryen";
export declare class VectorLoopUnroller {
    private readonly module;
    constructor(module: b.Module);
    rewrite(expr: number, func: number, tail?: boolean, grouped?: boolean, reuseWindows?: boolean, endIndex?: boolean, sparse?: boolean, align?: boolean): number;
}
