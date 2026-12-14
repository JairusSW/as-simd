import binaryen from "assemblyscript/binaryen";
export declare function fuseSelectedMasks(m: binaryen.Module, expr: number, algebra?: boolean): number;
export declare class SimdMaskRewriter {
    private readonly module;
    constructor(module: binaryen.Module);
    rewrites: number;
    rewrite(expr: binaryen.ExpressionRef): binaryen.ExpressionRef;
}
