import b from "assemblyscript/binaryen";
export declare function scheduleNativeFloatScale(m: b.Module, func: number, body: readonly number[], counter: number, saved: number, label: string, width: number, tunedF64Steps?: number, admission?: "probe" | "adaptive"): number;
