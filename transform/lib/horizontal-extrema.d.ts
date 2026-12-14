import b from "assemblyscript/binaryen";
export declare function deferHorizontalExtrema(m: b.Module, func: number, schedule: (banks: ReadonlyMap<number, readonly number[]>) => number, work: number, guard: number, body: number[], counter: number, saved: number, width: number): number;
