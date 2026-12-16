import b from "assemblyscript/binaryen";
export type FloatSignSchedule = "simd" | "gp" | "mixed";
export declare function floatSignSchedule(speedBuild: boolean): FloatSignSchedule | undefined;
export declare function scheduleFloatSigns(m: b.Module, func: number, body: readonly number[], counter: number, saved: number, label: string, schedule: FloatSignSchedule): number;
