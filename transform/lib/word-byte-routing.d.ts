import { CallExpression, Expression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import { type MappedByte } from "./byte-map-chain.js";
type PackedHalf = (words: string[]) => string;
type ByteMoves = Map<number, bigint>;
export declare function shuffleLaneBytes(call: CallExpression, injected: readonly string[]): number | undefined;
export declare function addByteMove(moves: ByteMoves, from: number, to: number, keep?: number): void;
export declare function wordPermutationCost(lanes: readonly number[]): number | undefined;
export declare function emitByteMapWord(bytes: readonly MappedByte[], start: number, words: string[], prefix: string, foldReplication: boolean): string;
export declare function permuteWordBytes(lanes: readonly number[], prefix: string, preferPacked: boolean): ((word: string) => string) | undefined;
export declare function factorCrossWordShuffle(bytes: readonly number[]): ((words: string[], fragment: string) => {
    gather: string;
    halves: string[];
}) | undefined;
export declare function packedByteRouting(bytes: readonly number[], prefix: string, multiply?: boolean): PackedHalf[] | undefined;
type VectorOperation = (expr: Expression) => string | undefined;
export declare function fuseStereoStores(fn: FunctionDeclaration, injected: readonly string[], vector: VectorOperation, helper: string, parse: (text: string) => Statement, halfwordsOnly?: boolean): {
    bytes: boolean;
    halfwords: boolean;
};
export {};
