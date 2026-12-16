import b from "assemblyscript/binaryen";
export type FloatBlendSchedule = "half-up" | "ceil" | "signed-half-up";
export declare function floatBlendSchedule(): FloatBlendSchedule | undefined;
export declare function byteFloatBlendEnabled(): boolean;
export declare function fuseFloatBlend(m: b.Module, func: number, expr: number, schedule: FloatBlendSchedule, bytes?: boolean): number;
