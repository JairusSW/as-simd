import b from "assemblyscript/binaryen";
export declare function weightedBytesEnabled(): boolean;
export declare function weightedByteLoop(expr: number): {
    sum: number;
    total: number;
    loop: b.LoopInfo;
    pointer: number;
    end: number;
    updates: number[];
} | undefined;
export declare function foldWeightedBytes(m: b.Module, func: number, expr: number, copyDelta?: number, readOnlyGroups?: boolean, pairedCopy?: boolean): number;
