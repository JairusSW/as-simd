import b from "assemblyscript/binaryen";
export type FirstLaneSchedule = "branch" | "packed";
export declare function shareBranchMask(m: b.Module, expr: number, func: number, previous?: number, firstLane?: FirstLaneSchedule): boolean;
export declare function shareComputedMask(m: b.Module, expr: number, func: number): boolean;
export declare function packedLaneSentinel(m: b.Module, expr: number, leadingCountFunction?: number): number;
export declare function firstLaneSentinel(m: b.Module, expr: number): number;
