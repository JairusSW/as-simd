import b from "assemblyscript/binaryen";
type PopulationSchedule = "simd" | "gp" | "mixed" | "arm64-wago" | "x64-v8";
type PopulationStoreSchedule = PopulationSchedule | "words" | "mixed-words" | "staged-words";
export declare function populationSchedule(speedBuild: boolean): PopulationSchedule | undefined;
export declare function populationStoreSchedule(speedBuild: boolean): PopulationStoreSchedule | undefined;
export declare function batchPopulationStream(m: b.Module, func: number, body: readonly number[], counter: number, saved: number, label: string, schedule: PopulationSchedule | undefined, storeSchedule?: PopulationStoreSchedule): number;
export {};
