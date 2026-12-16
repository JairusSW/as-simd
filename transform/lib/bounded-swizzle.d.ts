import b from "assemblyscript/binaryen";
export declare function literalByteVector(m: b.Module, expr: number): number[] | undefined;
export declare function composeSwizzles(m: b.Module, expr: number): number;
export declare function foldNibblePopcount(m: b.Module, expr: number): number;
export declare function lowerNibbleLookup(m: b.Module, func: number, expr: number, ramps: boolean): number;
export declare function boundedSwizzle(m: b.Module, expr: number, composed?: boolean): number;
