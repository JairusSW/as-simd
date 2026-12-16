import b from "assemblyscript/binaryen";
export declare function countedSigns(expr: number, op?: b.Operations): number;
type WideSignSchedule = "shuffle" | "narrow" | "swar";
export declare function wideSignSchedule(engine?: string): WideSignSchedule | undefined;
export type PackedSignMasks = "narrow" | "shuffle" | "mixed";
export declare function packSignMasks(m: b.Module, func: number, expr: number, schedule: PackedSignMasks, wordSchedule?: PackedSignMasks | false): number;
export declare function fuseWideSignCounts(m: b.Module, expr: number, schedule: WideSignSchedule): number;
export declare function fuseMaskCounts(m: b.Module, expr: number, func?: number): number;
export {};
