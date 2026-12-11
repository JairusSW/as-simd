import b from "assemblyscript/binaryen";
type MaskSchedule = "any" | "simple" | "compare";
type HalfwordSelection = "single" | "any";
export declare const affineBatchSize = 64;
export declare function batchMaskCounts(m: b.Module, func: number, body: number[], pos: number, label: string, enough: () => number, copyAt: (expr: number, block: number) => number, single?: {
    counter?: number;
    width: number;
    schedule: MaskSchedule;
    affineStep?: number;
    wide?: boolean;
    halfwordSelection?: HalfwordSelection;
}): number;
export {};
