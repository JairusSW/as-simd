import b from "assemblyscript/binaryen";
export declare function commonBytePredicates(): boolean;
export declare const vectorLoopExpressions: Set<b.ExpressionIds>;
export declare function hoistLoopConstants(m: b.Module, existingVectorLimit?: number): number;
