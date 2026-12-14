import b from "assemblyscript/binaryen";
export declare function extractedTerm(x: number): {
    lane: b.SIMDExtractInfo;
    op: number;
} | undefined;
export declare function sumPackedByteLanes(m: b.Module, packed: number): number;
export type PackedByteSum = {
    statement: number;
    effects: number;
    packed: number;
    sum: number;
};
export declare function deferHorizontalSum(m: b.Module, func: number, schedule: (batch?: PackedByteSum) => number, work: number, guard: number, body: number[], counter: number, saved: number, mixedByteSum: false | "auto" | "late" | "early" | "batch"): number;
