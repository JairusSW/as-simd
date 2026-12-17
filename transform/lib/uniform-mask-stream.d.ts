import b from "assemblyscript/binaryen";
type Mode = "simd" | "mixed" | "outline" | "gate" | "either" | "absorbing" | "split" | "tuned" | "fill-dispatch" | "fill-split" | "equal-residual";
export declare function uniformMaskRuns(m: b.Module, func: number, body: number[], count: number, saved: number, label: string, mode: Mode): number;
export {};
