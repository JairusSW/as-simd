import { CallExpression, Expression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import type { WordHelper } from "./word-helpers.js";
export type WordMapLoad = {
    argument: number;
    step: number;
    word: string;
};
export type WordMapStore = {
    types: string[];
    steps: string[];
    loads: WordMapLoad[];
    store: string;
    result: string;
    signedSaturation: boolean;
};
export declare function wordMapOffset(expr: Expression | null | undefined, index?: string): boolean;
export declare function wordFor(loop: Statement): {
    i: string;
    blocks: string;
    statements: Statement[];
} | undefined;
type MapCount = {
    blocks: string;
    pointer: string;
    total: string;
    mask?: string;
};
export declare function wordMapCounts(fn: FunctionDeclaration, injected: readonly string[], helpers: ReadonlyMap<string, WordHelper>, bindings: ReadonlySet<string>): Map<Statement, MapCount>;
export declare function fuseWordMaps(fn: FunctionDeclaration, stores: ReadonlyMap<CallExpression, WordMapStore>, prefix: string, definitions: string[], parse: (text: string) => Statement, counts?: ReadonlyMap<Statement, MapCount>, joinMaps?: boolean): boolean;
export {};
