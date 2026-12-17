import b from "assemblyscript/binaryen";
type VectorCopySchedule = {
    func: number;
    width: 4 | 8;
};
type EqualInputBulkKind = "copy" | "fill";
type EqualInputBulkHelpers = {
    names: Map<EqualInputBulkKind, string>;
    preserveCalls: boolean;
};
export declare function bulkEqualInputLoop(m: b.Module, expr: number, binaryMaps: boolean | "terminal", bitwiseMaps: boolean | "tree", helpers?: EqualInputBulkHelpers, repeatFunc?: number): {
    condition: number;
    fast: number;
    usesHelper: boolean;
    nested: boolean;
} | undefined;
export declare function bulkVectorMemory(m: b.Module, body: number[], strides: Map<number, number>, counter: number, originalLoop: number, range?: Pick<b.BinaryInfo, "op" | "left" | "right">, byteIndex?: boolean, pattern?: {
    func?: number;
    saved: number;
    repeatFunc?: number;
    vectorSchedule?: VectorCopySchedule;
}): {
    expression: number;
    replacesLoop: boolean;
} | undefined;
export declare function bulkRemainingBytes(m: b.Module, expr: number, label: string, body: number, guard: b.BinaryInfo, patternFunc?: number, repeatFunc?: number, vectorSchedule?: VectorCopySchedule): number | undefined;
export {};
