import b from "assemblyscript/binaryen";
export type FloatBlendSchedule = "half-up" | "ceil";
export declare function fuseFloatBlend(m: b.Module, func: number, expr: number, schedule: FloatBlendSchedule): number;
