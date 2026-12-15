import b from "assemblyscript/binaryen";
export type MappedByte = {
    source: number;
    keep: number;
    flip: number;
};
export declare const zeroByte: MappedByte;
export declare const identityBytes: {
    source: number;
    keep: number;
    flip: number;
}[];
export declare const byteMaskOperations: readonly ["and", "andnot", "or", "xor"];
export type ByteMapPermutation = "1" | "swizzle" | "shuffle";
export declare function maskBytes(input: readonly MappedByte[], constant: readonly number[], operation: typeof byteMaskOperations[number]): MappedByte[];
export declare function byteMapChain(m: b.Module, values: readonly number[], permutation: ByteMapPermutation): ((_input: number) => number) | undefined;
