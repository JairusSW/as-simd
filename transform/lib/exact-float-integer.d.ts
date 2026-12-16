import b from "assemblyscript/binaryen";
export declare function constantF32Splat(m: b.Module, expr: number): number | undefined;
export declare function lowerExactFloatInteger(m: b.Module, expr: number, func?: number, fractional?: boolean | "unsigned-ceil"): number;
