import b from "assemblyscript/binaryen";
import type { IntegerFloatComparisonMode } from "./int-float-compare.js";
import { ExpressionRewriter } from "./visitor.js";
export declare function fuseLaneIntervals(m: b.Module, expr: number, allowScalarI32?: boolean): number;
export declare class LaneIntervalFusion extends ExpressionRewriter {
    private readonly allowScalarI32;
    rewrites: number;
    constructor(module: b.Module, allowScalarI32: boolean);
    protected rewrite(expr: number): number;
}
export declare function fuseExposedIntervals(module: b.Module, integerIntervalPairs: IntegerFloatComparisonMode, cleanup: readonly string[], allowScalarI32?: boolean): number;
