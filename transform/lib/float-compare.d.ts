import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class FloatComparisons extends ExpressionRewriter {
    private readonly options;
    private readonly bounds;
    private readonly divisionBounds;
    rewrites: number;
    constructor(module: b.Module, options?: {
        squareRoots?: boolean;
        vectorRootsOnly?: boolean;
        divisions?: boolean;
        vectorDivisionsOnly?: boolean;
    });
    protected rewrite(expr: number): number;
    private cutoff;
    private divisionCutoff;
    private lowerDivision;
    lower(expr: number, func: number): number;
}
