import b from "assemblyscript/binaryen";
import type { FloatComparisons } from "./float-compare.js";
type FloatPairs = boolean | "mixed";
export declare function packBoundedNarrow(m: b.Module, expr: number, swizzle: boolean): number;
export declare function fuseNarrowMasks(m: b.Module, expr: number, func?: number, extended?: boolean, floats?: FloatComparisons, floatPairs?: FloatPairs): number;
export declare function fuseWrappingNarrow(m: b.Module, expr: number, func?: number): number;
export {};
