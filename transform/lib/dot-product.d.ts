import b from "assemblyscript/binaryen";
export declare function relaxedByteDotAdd(m: b.Module, input: number, weights: number, accumulator: number): number;
export declare function signedByteBias(m: b.Module, input: number): number;
export declare function byteDotsEnabled(m: b.Module): boolean;
export declare function adlerByteDotSchedule(m: b.Module): "weights" | "both" | undefined;
export declare function fuseNarrowByteDots(m: b.Module, expr: number): number;
export declare function widenRelaxedByteDots(m: b.Module, expr: number): number;
export declare function fusePairwiseProduct(module: b.Module, reduction: b.UnaryInfo, expr: number): number;
