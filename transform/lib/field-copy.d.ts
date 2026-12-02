import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class FieldAccessors {
    readonly reads: Map<string, number>;
    readonly writes: Map<string, number>;
}
export declare class FieldCopies extends ExpressionRewriter {
    private readonly accessors;
    private readonly uses;
    constructor(m: b.Module, accessors: FieldAccessors);
    private functionUses;
    private emptyRoot;
    protected rewrite(expr: number): number;
}
