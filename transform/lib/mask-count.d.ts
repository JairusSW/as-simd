import b from "assemblyscript/binaryen";
type WideSignSchedule = "shuffle" | "narrow" | "swar";
export declare function wideSignSchedule(engine?: string): WideSignSchedule | undefined;
export declare function fuseWideSignCounts(m: b.Module, expr: number, schedule: WideSignSchedule): number;
export declare function fuseMaskCounts(m: b.Module, expr: number, func?: number): number;
export {};
