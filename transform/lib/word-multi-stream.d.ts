import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
type PackedValue = (words: readonly string[]) => string;
export declare function indexedMultiWordMap(expr: Expression, prefix: string, vector: (call: CallExpression) => string | undefined, lane: (call: CallExpression) => string | undefined, pointer: (expr: Expression) => string | undefined, resolve: (expr: Expression) => Expression, arithmeticOnly: boolean): {
    sources: string[];
    emit: PackedValue;
} | undefined;
export {};
