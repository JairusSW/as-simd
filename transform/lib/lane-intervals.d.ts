import b from "assemblyscript/binaryen";
import type { IntegerFloatComparisonMode } from "./int-float-compare.js";
import { ExpressionRewriter } from "./visitor.js";
export declare function fuseLaneIntervals(m: b.Module, expr: number): number;
export declare class LaneIntervalFusion extends ExpressionRewriter {
    rewrites: number;
    protected rewrite(expr: number): number;
}
export declare function fuseExposedIntervals(module: b.Module, integerIntervalPairs: IntegerFloatComparisonMode, cleanup: readonly string[]): number;
