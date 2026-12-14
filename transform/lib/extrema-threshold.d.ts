import b from "assemblyscript/binaryen";
type Width = 8 | 16 | 32;
type Relation = "lt" | "le" | "gt" | "ge";
export declare function irrelevantExtremumBound(bits: Width, signed: boolean, maximum: boolean, relation: Relation, reversed: boolean, bound: number, cutoff: number): boolean;
export declare function foldExtremaThreshold(m: b.Module, expr: number): number;
export {};
