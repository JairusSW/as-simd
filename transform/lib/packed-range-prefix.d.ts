import b from "assemblyscript/binaryen";
export type RangePrefixMode = "word" | "peel";
export declare function packShortRangePrefixes(module: b.Module, mode: RangePrefixMode): number;
