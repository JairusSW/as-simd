import binaryen from "binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class SimdMaskRewriter extends ExpressionRewriter {
    rewrites: number;
    protected rewrite(expr: binaryen.ExpressionRef): binaryen.ExpressionRef;
}
