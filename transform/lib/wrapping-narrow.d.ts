import b from "assemblyscript/binaryen";
import type { FloatComparisons } from "./float-compare.js";
export declare function packBoundedNarrow(m: b.Module, expr: number, swizzle: boolean): number;
export declare function fuseNarrowMasks(m: b.Module, expr: number, func?: number, extended?: boolean, floats?: FloatComparisons, floatPairs?: boolean): number;
export declare function fuseWrappingNarrow(m: b.Module, expr: number, func?: number): number;
