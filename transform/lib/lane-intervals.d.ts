import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare function fuseLaneIntervals(m: b.Module, expr: number): number;
export declare class LaneIntervalFusion extends ExpressionRewriter {
    rewrites: number;
    protected rewrite(expr: number): number;
}
