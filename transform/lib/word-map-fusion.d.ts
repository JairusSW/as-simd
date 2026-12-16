import { CallExpression, Expression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import type { WordHelper } from "./word-helpers.js";
export type WordMapLoad = {
    argument: number;
    step: number;
    word: string;
};
export type PackedMapLoad = {
    argument: number;
    offset: number;
};
export type WordMapStore = {
    types: string[];
    steps: string[];
    loads: WordMapLoad[];
    store: string;
    result: string;
    signedSaturation: boolean;
    operator?: string;
    maskedBlend?: "luma" | "pcm";
    packedLoads?: PackedMapLoad[];
};
export declare function wordMapOffset(expr: Expression | null | undefined, index?: string, shift?: number): boolean;
export declare function wordFor(loop: Statement, allowSingleStore?: boolean, allowRange?: boolean, allowByteStride?: boolean, allowSignedZero?: boolean): {
    i: string;
    blocks: string;
    first: string | undefined;
    type: "i32" | "u32" | "usize";
    byteStride: boolean;
    statements: Statement[];
} | undefined;
type LaneCount = {
    width: 8 | 16;
    equal: boolean;
    absolute: boolean;
    bound: string;
};
type MapCount = {
    blocks: string;
    pointer: string;
    total: string;
    mask?: string;
    lanes?: LaneCount;
};
export declare function wordCall(expr: Expression | null, ns: string, method: string, args: number): CallExpression | undefined;
export declare function wordMapCounts(fn: FunctionDeclaration, injected: readonly string[], helpers: ReadonlyMap<string, WordHelper>, bindings: ReadonlySet<string>, packedCounts: boolean): Map<Statement, MapCount>;
export declare function fuseWordMaps(fn: FunctionDeclaration, stores: ReadonlyMap<CallExpression, WordMapStore>, prefix: string, definitions: string[], parse: (text: string) => Statement, counts?: ReadonlyMap<Statement, MapCount>, joinMaps?: boolean): boolean;
export {};
