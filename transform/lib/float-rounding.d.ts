import b from "assemblyscript/binaryen";
export declare function integralFloatBound(m: b.Module, expr: number, width: 32 | 64, vector: boolean): boolean;
export declare function eliminateFloatRounding(m: b.Module, expr: number): number;
