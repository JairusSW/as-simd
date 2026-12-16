import b from "assemblyscript/binaryen";
export type PopulationSchedule = "simd" | "gp" | "mixed";
export declare function batchPopulationStream(m: b.Module, func: number, body: readonly number[], counter: number, saved: number, label: string, schedule: PopulationSchedule): number;
