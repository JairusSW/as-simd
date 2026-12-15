import b from "assemblyscript/binaryen";
type Width = 8 | 16 | 32;
type Relation = "lt" | "le" | "gt" | "ge";
type Equality = "eq" | "ne";
export declare function extremumEquality(bits: Width, signed: boolean, maximum: boolean, relation: Equality, bound: number, cutoff: number): Equality | Relation | undefined;
export declare function irrelevantExtremumBound(bits: Width, signed: boolean, maximum: boolean, relation: Relation, reversed: boolean, bound: number, cutoff: number): boolean;
export declare function foldExtremaThreshold(m: b.Module, expr: number): number;
export {};
