import b from "assemblyscript/binaryen";
export declare function boxSumWidth(): string | undefined;
export declare function isBoxSumArithmetic(op: number): boolean;
export declare function boxSumRow(load: b.LoadInfo): number | undefined;
export declare function boxSumResult(m: b.Module, expr: number): {
    readonly input: number;
    readonly bytes: number;
    readonly bits: 8 | 16 | 32;
    readonly add: b.Operations;
    readonly normalize: (weight: number) => number;
    readonly terms: (expr: number) => [value: number, weight: number][] | undefined;
    readonly column: (values: readonly {
        value: number;
        weight: number;
    }[]) => number;
    readonly finish: (value: number, bias: number) => number;
} | undefined;
export declare function scheduleBoxSum(m: b.Module, width: number, taps: number, tapStride: number, slot: () => number, column: (offset: number) => number, add: (a: number, b: number) => number, store: (offset: number, value: number) => number): {
    seed: number[];
    steps: number[];
    needed: number;
};
