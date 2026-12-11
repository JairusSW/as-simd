import b from "assemblyscript/binaryen";
type MaskSchedule = "any" | "simple" | "compare";
export declare function batchMaskCounts(m: b.Module, func: number, body: number[], pos: number, label: string, enough: () => number, copyAt: (expr: number, block: number) => number, single?: {
    counter?: number;
    width: number;
    schedule: MaskSchedule;
    affineStep?: number;
    wide?: boolean;
}): number;
export {};
