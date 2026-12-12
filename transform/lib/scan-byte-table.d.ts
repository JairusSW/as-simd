import b from "assemblyscript/binaryen";
export declare function scanByteTable(m: b.Module, predicates: readonly number[]): {
    low: number[];
    high: number[];
    masks: number[];
} | undefined;
