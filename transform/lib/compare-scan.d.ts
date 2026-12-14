import b from "assemblyscript/binaryen";
export type CompareScanSchedule = "simd" | "mixed" | "offset" | "end-index";
export declare function groupCompareScan(m: b.Module, func: number, expr: number, schedule: CompareScanSchedule): number;
