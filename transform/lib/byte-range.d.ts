import b from "assemblyscript/binaryen";
export declare function classifyByteRange(m: b.Module, set: boolean[], get: () => number, nativeUnsigned?: boolean): number;
export declare function classifyFoldedRanges(m: b.Module, set: boolean[], get: () => number): number;
export declare function rotatedByteSet(members: readonly number[], maxExtra?: number): {
    base: number;
    fixed: number;
    extras: number[];
} | undefined;
export declare function classifyRotatedByteSet(m: b.Module, members: readonly number[], get: () => number): number;
