import b from "assemblyscript/binaryen";
export declare function packScanNeedles(m: b.Module, mask: b.UnaryInfo, pointer: number, group: number): {
    vectors: number[];
    restore: number;
} | undefined;
