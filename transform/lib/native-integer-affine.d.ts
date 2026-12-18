import b from "assemblyscript/binaryen";
import type { IntegerProductFactoring } from "./target.js";
import { ExpressionRewriter } from "./visitor.js";
export declare class QwordConstantProducts extends ExpressionRewriter {
    private readonly schedule;
    constructor(m: b.Module, schedule: "sparse" | "narrow" | "auto");
    runLoop(expr: number, func: number): number;
    protected rewrite(expr: number): number;
}
export declare function factorWeightedSum(m: b.Module, expr: number, laneWeightsOnly?: boolean): number;
export declare function fuseIntegerAffine(m: b.Module, expr: number, factorProducts?: IntegerProductFactoring): number;
