import b from "assemblyscript/binaryen";
export declare function bulkVectorMemory(m: b.Module, body: number[], strides: Map<number, number>, counter: number, originalLoop: number, range?: b.BinaryInfo): {
    expression: number;
    replacesLoop: boolean;
} | undefined;
