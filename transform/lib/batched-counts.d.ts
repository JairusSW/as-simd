import b from "assemblyscript/binaryen";
export declare function batchMaskCounts(m: b.Module, func: number, body: number[], pos: number, label: string, enough: () => number, copyAt: (expr: number, block: number) => number, counted?: {
    counter: number;
    width: number;
}): number;
