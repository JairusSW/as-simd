import { Expression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
type PackedHalf = (words: string[]) => string;
export declare function packedByteRouting(bytes: readonly number[], prefix: string): PackedHalf[] | undefined;
type VectorOperation = (expr: Expression) => string | undefined;
export declare function fuseStereoByteStores(fn: FunctionDeclaration, injected: readonly string[], vector: VectorOperation, helper: string, parse: (text: string) => Statement): boolean;
export {};
