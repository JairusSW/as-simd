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
export type WideLaneCountSchedule = "lanes" | "packed" | "auto";
export declare function wideLaneCountSchedule(speedBuild: boolean): WideLaneCountSchedule | undefined;
export declare function batchWideLaneCounts(m: b.Module, func: number, body: readonly number[], counter: number, strides: ReadonlyMap<number, number>, label: string, copyAt: (expr: number, i: number) => number, schedule: WideLaneCountSchedule): number;
export {};
