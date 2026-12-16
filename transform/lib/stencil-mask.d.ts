import b from "assemblyscript/binaryen";
type Schedule = "bits" | "packed" | "mixed" | "arm64-wago";
export declare function foldStencilMask(m: b.Module, func: number, expr: number, schedule: Schedule, halfwordMorphologyOnly?: boolean): number;
export {};
