import b from "assemblyscript/binaryen";
export type RecordCountSchedule = "pairs4" | "pairs8" | "narrow4";
export declare function batchNativeRecordCount(m: b.Module, func: number, body: readonly number[], counter: number, saved: number, label: string, schedule: RecordCountSchedule): number;
