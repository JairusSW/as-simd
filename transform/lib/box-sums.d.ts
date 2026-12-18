import b from "assemblyscript/binaryen";
export declare function portableBoxSums(): boolean;
export declare function boxSumWidth(): string | undefined;
export declare function groupedBoxSumsEnabled(): boolean;
export declare function isBoxSumArithmetic(op: number): boolean;
type BoxTap = {
    offset: number;
    weight: number;
};
type BoxTerm = {
    value: number;
    weight: number;
};
export type BoxGroup = {
    rows: {
        source: number;
        weight: number;
    }[];
    horizontal: BoxTap[];
};
export declare function groupBoxRows(rows: readonly {
    source: number;
    taps: readonly BoxTap[];
}[], laneBytes: number): BoxGroup[] | undefined;
export declare function factorBoxWeights(rows: readonly (readonly number[])[], normalize: (n: number) => number): {
    vertical: number[];
    horizontal: number[];
} | undefined;
export declare function boxSumRow(load: b.LoadInfo): number | undefined;
export declare function boxSumResult(m: b.Module, expr: number): {
    readonly input: number;
    readonly bytes: number;
    readonly bits: 8 | 16 | 32;
    readonly add: b.Operations;
    readonly normalize: (weight: number) => number;
    readonly terms: (expr: number) => [value: number, weight: number][] | undefined;
    readonly column: (values: readonly BoxTerm[]) => number;
    readonly horizontal: (values: readonly BoxTerm[]) => number;
    readonly finish: (value: number, bias: number) => number;
} | undefined;
export declare function scheduleSeparableBox(m: b.Module, width: number, taps: readonly BoxTap[], slot: () => number, column: (offset: number) => number, horizontal: (values: readonly BoxTerm[]) => number, store: (offset: number, value: number) => number): {
    steps: number[];
    seed: number[];
    needed: number;
};
export declare function scheduleGroupedBox(m: b.Module, width: number, groups: readonly BoxGroup[], slot: () => number, load: (source: number, offset: number) => number, sum: (values: readonly BoxTerm[]) => number, horizontal: (values: readonly BoxTerm[]) => number, store: (offset: number, value: number) => number): {
    seed: number[];
    steps: number[];
    needed: number;
};
export declare function scheduleBoxSum(m: b.Module, width: number, taps: number, tapStride: number, slot: () => number, column: (offset: number) => number, add: (a: number, b: number) => number, store: (offset: number, value: number) => number): {
    seed: number[];
    steps: number[];
    needed: number;
};
export {};
