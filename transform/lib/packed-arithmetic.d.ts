import b from "assemblyscript/binaryen";
export declare function fusePackedTags(m: b.Module, expr: number): number;
export declare function preservesLocal(expr: number, index: number): boolean;
export type BoxAverageInputs = {
    bytes: 1 | 2;
    inputs: readonly number[];
};
export declare function fuseMaskedAverage(m: b.Module, expr: number, allowHalfwords?: boolean): number;
export declare function fusePackedArithmetic(m: b.Module, expr: number, func?: number, speedBuild?: boolean, boxInputs?: Map<number, BoxAverageInputs>): number;
export declare function signedQuarterHalfUp(m: b.Module, expr: number): boolean;
export declare function sameInputs(left: number, right: number, repeatedLeft: number, repeatedRight: number, commutative: boolean): boolean;
export declare function packedQuarterAverage(m: b.Module, bits: 8 | 16, signed: boolean, bias: number, a: number, repeatedA: number, other: number): number;
