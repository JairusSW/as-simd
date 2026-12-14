import b from "assemblyscript/binaryen";
export declare function translateSaturatedThreshold(bits: 8 | 16, signed: boolean, crossesAbove: boolean, cutoff: number, offset: number, subtract: boolean): number | undefined;
export declare function foldSaturatedThreshold(m: b.Module, expr: number): number;
