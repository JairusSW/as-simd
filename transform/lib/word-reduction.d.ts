import { Expression, IdentifierExpression } from "assemblyscript/dist/assemblyscript.js";
export declare function wordReduction(root: Expression, injected: readonly string[], vectors: Set<string>): {
    vector: IdentifierExpression;
    body: string;
    fold: (lo: string, hi: string) => string;
} | undefined;
