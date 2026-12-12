import b from "assemblyscript/binaryen";
type PopcountInput = {
    saved: number;
    source: number;
    wordLocal: number;
};
export declare function popcountLoadSchedule(speedBuild: boolean): "all" | "single" | "expose" | undefined;
export declare function exposeLanePopcountInputs(m: b.Module): void;
export declare function lanePopcount(m: b.Module, func: number, expr: number, inputs: Map<number, PopcountInput>): number;
export declare function storeLanePopcounts(m: b.Module, func: number, expr: number, inputs: Map<number, PopcountInput>, scalarLoads?: "all" | "single" | "expose"): number;
export {};
