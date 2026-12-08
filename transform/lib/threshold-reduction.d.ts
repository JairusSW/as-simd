import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare function shareByteThreshold(m: b.Module, func: number, first: number, next: number): boolean;
export declare class SignTests extends ExpressionRewriter {
    rewrites: number;
    protected rewrite(expr: number): number;
}
