import b from "assemblyscript/binaryen";
export type DeltaCountSchedule = "ordered" | "staged" | "staged8" | "mixed" | "mixed8" | "extract";
export declare function batchDeltaCount(m: b.Module, func: number, body: readonly number[], counter: number, saved: number, label: string, schedule: DeltaCountSchedule): number;
