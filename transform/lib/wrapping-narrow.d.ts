import b from "assemblyscript/binaryen";
export declare function packBoundedNarrow(m: b.Module, expr: number, swizzle: boolean): number;
export declare function fuseNarrowMasks(m: b.Module, expr: number, func?: number): number;
export declare function fuseWrappingNarrow(m: b.Module, expr: number, func?: number): number;
