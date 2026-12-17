import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
import { type IntegerFloatComparisonMode } from "./int-float-compare.js";
export declare function isOrderedFloatComparison(op: number): boolean;
export declare function lowerNaNMask(m: b.Module, expr: number, func: number, mode: "1" | "2"): number;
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
        integerConversions?: IntegerFloatComparisonMode;
        integerIntervalPairs?: IntegerFloatComparisonMode;
        integerOperandPairs?: boolean;
    });
    protected rewrite(expr: number): number;
    lowerRangeBlock(block: number): number;
    private cutoff;
    private arithmeticCutoff;
    private lowerRounding;
    private emitOrdered;
    private lowerArithmetic;
    lower(expr: number, func: number): number;
    private lowerIntegerPair;
    private lowerOne;
}
