import b from "assemblyscript/binaryen";
export declare function signedComparisonInput(m: b.Module, cmp: b.BinaryInfo): {
    input: number;
    negative: boolean;
    width: 8 | 16 | 32 | 64;
} | undefined;
export declare function signedSignInput(m: b.Module, mask: b.UnaryInfo): {
    input: number;
    negative: boolean;
    width: 8 | 16 | 32;
} | undefined;
export declare function signedSignThreshold(m: b.Module, expr: number, words?: boolean): number;
export declare function signThreshold(m: b.Module, expr: number): number;
export declare function recoverSignThreshold(m: b.Module, mask: b.UnaryInfo): number;
