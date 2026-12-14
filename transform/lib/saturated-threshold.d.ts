import b from "assemblyscript/binaryen";
export declare function translateSaturatedThreshold(bits: 8 | 16, signed: boolean, crossesAbove: boolean, cutoff: number, offset: number, subtract: boolean): number | undefined;
type ThresholdPlan = {
    bits: 8 | 16;
    signed: boolean;
    input: number;
    greater: boolean;
    cutoff: number;
    compare(value: number): number;
};
export declare function saturatedThreshold(m: b.Module, expr: number, forwarded?: number): ThresholdPlan | undefined;
export declare function foldSaturatedThreshold(m: b.Module, expr: number): number;
export {};
