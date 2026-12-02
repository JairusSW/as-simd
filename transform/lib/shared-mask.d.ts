import b from "assemblyscript/binaryen";
export declare function shareBranchMask(m: b.Module, expr: number, func: number, previous?: number): boolean;
export declare function shareComputedMask(m: b.Module, expr: number, func: number): boolean;
export declare function firstLaneSentinel(m: b.Module, expr: number): number;
