import b from "assemblyscript/binaryen";
export type FirDotSchedule = "zip2" | "zip4" | "split2" | "split4";
export declare function dotFirLoads(m: b.Module, func: number, body: readonly number[], count: number, saved: number, label: string, schedule: FirDotSchedule): number;
