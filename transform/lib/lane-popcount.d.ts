import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
type PopcountInput = {
    saved: number;
    source: number;
    wordLocal: number;
};
export declare class PackedPopcountSchedule extends ExpressionRewriter {
    rewrites: number;
    run(): void;
    protected rewrite(expr: number): number;
}
export declare function popcountLoadSchedule(speedBuild: boolean): "all" | "single" | "expose" | undefined;
export declare function exposeLanePopcountInputs(m: b.Module): void;
export declare function lanePopcount(m: b.Module, func: number, expr: number, inputs: Map<number, PopcountInput>, horizontal?: "swizzle" | "shuffle"): number;
export declare function storeLanePopcounts(m: b.Module, func: number, expr: number, inputs: Map<number, PopcountInput>, scalarLoads?: "all" | "single" | "expose"): number;
export {};
