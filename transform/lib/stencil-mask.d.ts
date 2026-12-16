import b from "assemblyscript/binaryen";
type Schedule = "bits" | "packed" | "mixed" | "arm64-wago";
export declare function foldStencilMask(m: b.Module, func: number, expr: number, schedule: Schedule, halfwordMorphologyOnly?: boolean): number;
export type StencilRoll = 1 | 4 | "packed";
export declare function rollStencilMask(m: b.Module, func: number, body: readonly number[], count: number, saved: number, label: string, schedule: StencilRoll, qualifiedOnly: boolean): number;
export {};
