import b from "assemblyscript/binaryen";
type Schedule = "bits" | "packed" | "mixed" | "arm64-wago";
export declare function foldStencilMask(m: b.Module, func: number, expr: number, schedule: Schedule, halfwordMorphologyOnly?: boolean): number;
export declare function rollStencilMask(m: b.Module, func: number, body: readonly number[], count: number, saved: number, label: string, width: 1 | 4, qualifiedOnly: boolean): number;
export {};
