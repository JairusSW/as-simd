import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
export type WordPredicateMode = false | "all" | {
    signedExtremaOnly: boolean;
    delta32: boolean;
    byteBlend: boolean;
};
type EqualWordInputs = {
    left: number;
    right: number;
    result: {
        source: number;
    } | {
        byte: number;
    };
};
export declare function predicateWord(prefix: string, op: string, type: string, a: string, b: string): string;
export declare function indexedMultiWordMap(expr: Expression, prefix: string, vector: (call: CallExpression) => string | undefined, lane: (call: CallExpression) => string | undefined, pointer: (expr: Expression) => string | undefined, resolve: (expr: Expression) => Expression, arithmeticOnly: boolean, specializeEqual: boolean, wide: boolean, predicates?: WordPredicateMode): {
    sources: string[];
    emit: (words: readonly string[]) => string;
    alternatives: EqualWordInputs[];
    bitwiseOnly: boolean;
    hasPredicate: boolean;
} | undefined;
export declare function equalWordInputBody(alternatives: readonly EqualWordInputs[], params: readonly string[], prefix: string): string;
export {};
