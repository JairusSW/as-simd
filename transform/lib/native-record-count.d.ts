import b from "assemblyscript/binaryen";
export type RecordCountSchedule = "pairs4" | "pairs8" | "narrow4" | "narrow8" | "words8" | "mixed8" | "shuffle4";
export declare function exposeNativeRecordMasks(m: b.Module): void;
export declare function recordCountUpdate(m: b.Module, expr: number): {
    update: b.LocalSetInfo;
    equal: boolean;
    value: number;
    pair: b.BinaryInfo | undefined;
} | undefined;
export declare function batchNativeRecordCount(m: b.Module, func: number, body: readonly number[], counter: number, saved: number, label: string, schedule: RecordCountSchedule, range?: {
    minimum: number;
    maximum?: number;
}): number;
export declare function packRecordMasks(m: b.Module, masks: number[], narrow: boolean, equal: boolean): number[];
