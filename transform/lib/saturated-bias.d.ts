import b from "assemblyscript/binaryen";
type Lane = {
    bits: 8 | 16;
    signed: boolean;
    add: number;
    sub: number;
};
export declare function laneValue(bits: 8 | 16, signed: boolean, raw: number): number;
export declare function saturatedOffset(m: b.Module, expr: number, lane: Lane): {
    input: number;
    amount: number;
    immediate: number;
    subtract: boolean;
} | undefined;
type Step = {
    op: "add_sat" | "sub_sat" | "min" | "max" | "add";
    value: number;
};
type Plan = {
    steps: Step[];
} | {
    constant: number;
};
export declare function saturatedBias(bits: 8 | 16, signed: boolean, offsets: readonly number[], maximumOperations?: number): Plan | undefined;
export declare function foldSaturatedBias(m: b.Module, expr: number): number;
export declare function exposeChannelBiasInputs(m: b.Module): void;
export declare function foldChannelClippedBias(m: b.Module, expr: number): number;
export {};
