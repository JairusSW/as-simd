import b from "assemblyscript/binaryen";
export declare function extractedTerm(x: number): {
    lane: b.SIMDExtractInfo;
    op: number;
} | undefined;
export declare function deferHorizontalSum(m: b.Module, func: number, schedule: () => number, work: number, guard: number, body: number[], counter: number, saved: number, mixedByteSum: false | "auto" | "late" | "early"): number;
