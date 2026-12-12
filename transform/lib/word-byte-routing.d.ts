import { Expression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
type PackedHalf = (words: string[]) => string;
export declare function packedByteRouting(bytes: readonly number[], prefix: string, multiply?: boolean): PackedHalf[] | undefined;
type VectorOperation = (expr: Expression) => string | undefined;
export declare function fuseStereoStores(fn: FunctionDeclaration, injected: readonly string[], vector: VectorOperation, helper: string, parse: (text: string) => Statement, halfwordsOnly?: boolean): {
    bytes: boolean;
    halfwords: boolean;
};
export {};
