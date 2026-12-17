import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class LaneComparisons extends ExpressionRewriter {
    rewrites: number;
    private facts?;
    runFunction(fn: number): void;
    protected rewrite(expr: number): number;
}
export declare function foldHighLaneMask(m: b.Module, expr: number, mode: "compare" | "shift", halfwordsOnly?: boolean): number;
export declare function fuseVectorRange(m: b.Module, expr: number, allowSigned: boolean, unsignedMinWidth: number): number;
