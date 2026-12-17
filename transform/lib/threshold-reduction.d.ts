import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare function shareByteThreshold(m: b.Module, func: number, first: number, next: number): boolean;
export declare function predicateWidth(expr: number, depth?: number): number;
export declare class SelectedMaskTests extends ExpressionRewriter {
    private readonly laneWidths;
    private readonly zeroOnly;
    rewrites: number;
    constructor(m: b.Module, laneWidths?: number, zeroOnly?: boolean);
    protected rewrite(expr: number): number;
}
export declare class FullMaskTests extends ExpressionRewriter {
    private readonly loopEquality;
    rewrites: number;
    private loopDepth;
    constructor(m: b.Module, loopEquality?: boolean);
    protected visit(expr: number): number;
    protected rewrite(expr: number): number;
}
export declare class SignTests extends ExpressionRewriter {
    private readonly mode;
    rewrites: number;
    private loopDepth;
    private readonly blocks;
    constructor(m: b.Module, mode?: string);
    private booleanMask;
    protected visitCondition(expr: number): number;
    protected visit(expr: number): number;
    protected rewrite(expr: number): number;
    private delayBranchMask;
    private delayIfMask;
    private lazyMask;
}
