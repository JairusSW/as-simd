import b from "assemblyscript/binaryen";
type Load = {
    base: number;
    offset: number;
    op: number;
    bytes: number;
};
export declare function readFirLoad(expr: number): Load | undefined;
export declare function firRollingWeightMode(): "all" | "lanes" | undefined;
export declare function exposeFirWeights(m: b.Module): void;
export declare function rollFirLoads(m: b.Module, func: number, body: readonly number[], count: number, saved: number, label: string, width: number): number;
export {};
