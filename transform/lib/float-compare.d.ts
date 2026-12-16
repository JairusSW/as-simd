import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class FloatComparisons extends ExpressionRewriter {
    private readonly options;
    private readonly bounds;
    private readonly arithmeticBounds;
    private readonly roundingBounds;
    rewrites: number;
    constructor(module: b.Module, options?: {
        squareRoots?: boolean;
        vectorRootsOnly?: boolean;
        divisions?: boolean;
        vectorDivisionsOnly?: boolean;
        affine?: boolean;
        vectorAffineOnly?: boolean;
        ranges?: boolean | "scalar";
        rounding?: boolean | "directed";
        vectorRoundingOnly?: boolean;
        integerConversions?: boolean;
        vectorConversionsOnly?: boolean;
    });
    protected rewrite(expr: number): number;
    lowerRangeBlock(block: number): number;
    private cutoff;
    private arithmeticCutoff;
    private lowerRounding;
    private emitOrdered;
    private lowerArithmetic;
    lower(expr: number, func: number): number;
    private lowerOne;
}
