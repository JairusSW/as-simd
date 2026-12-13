import binaryen from "assemblyscript/binaryen";
type ExpressionRef = binaryen.ExpressionRef;
type Module = binaryen.Module;
export interface SwarOptimizationStats {
    expressions: number;
    rewrites: number;
}
type Width = 32 | 64;
export type Ctz32Schedule = "all" | "halfword";
export declare function optimizeSwarExpressions(module: Module, functions?: ReadonlySet<number>, inlineCtz64?: boolean, inlineCtz32?: Ctz32Schedule): SwarOptimizationStats;
export declare function foldScalarRotations(module: Module, normalize?: boolean): number;
export declare function integerConstantValue(expr: ExpressionRef, width: Width): bigint | null;
export {};
