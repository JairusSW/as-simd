import binaryen from "assemblyscript/binaryen";
type ExpressionRef = binaryen.ExpressionRef;
type Module = binaryen.Module;
export interface SwarOptimizationStats {
    expressions: number;
    rewrites: number;
}
type Width = 32 | 64;
export declare function optimizeSwarExpressions(module: Module, functions?: ReadonlySet<number>, inlineCounts?: boolean): SwarOptimizationStats;
export declare function integerConstantValue(expr: ExpressionRef, width: Width): bigint | null;
export {};
