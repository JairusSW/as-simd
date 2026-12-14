import b from "assemblyscript/binaryen";
export declare function rotateBytes(m: b.Module, expr: number): number;
export declare function composeByteRotations(m: b.Module, func: number, expr: number, swapHalfwords: boolean): number;
export declare function preferReverseSwizzle(): boolean;
export declare function reverseWordMask(mask: readonly number[]): boolean;
export declare function selectReverseSwizzle(m: b.Module, expr: number): number;
export declare function preferOneInputSwizzle(): boolean;
export declare function hasDedicatedShuffle(indices: readonly number[]): boolean;
export declare function selectOneInputSwizzle(m: b.Module, expr: number): number;
export declare function matchWordByteRotate(expr: b.ExpressionInfo): {
    input: number;
    distances: readonly [number, number];
} | undefined;
export declare function selectRotate8Shifts(m: b.Module, expr: number, func: number): number;
