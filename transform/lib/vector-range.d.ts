import b from "assemblyscript/binaryen";
export declare function foldHighLaneMask(m: b.Module, expr: number, mode: "compare" | "shift", halfwordsOnly?: boolean): number;
export declare function fuseVectorRange(m: b.Module, expr: number, allowSigned: boolean, unsignedMinWidth: number): number;
