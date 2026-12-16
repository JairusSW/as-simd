import b from "assemblyscript/binaryen";
type Range = readonly [min: number, max: number];
export declare function constantF32Splat(m: b.Module, expr: number): number | undefined;
export declare function exactVectorIntegerRange(m: b.Module, value: number, signed: boolean, depth?: number): Range | undefined;
export declare function lowerExactFloatInteger(m: b.Module, expr: number, func?: number, fractional?: boolean | "unsigned-ceil"): number;
export {};
