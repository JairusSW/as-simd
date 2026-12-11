import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare function shareByteThreshold(m: b.Module, func: number, first: number, next: number): boolean;
export declare class SignTests extends ExpressionRewriter {
    private readonly mode;
    rewrites: number;
    constructor(m: b.Module, mode?: string);
    private booleanMask;
    protected visitCondition(expr: number): number;
    protected rewrite(expr: number): number;
    private delayBranchMask;
}
