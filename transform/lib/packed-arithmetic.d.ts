import b from "assemblyscript/binaryen";
export declare function fusePackedTags(m: b.Module, expr: number): number;
export declare function preservesLocal(expr: number, index: number): boolean;
export type BoxAverageInputs = {
    bytes: 1 | 2;
    inputs: readonly number[];
};
export declare function fusePackedArithmetic(m: b.Module, expr: number, func?: number, speedBuild?: boolean, boxInputs?: Map<number, BoxAverageInputs>): number;
export declare function signedQuarterHalfUp(m: b.Module, expr: number): boolean;
