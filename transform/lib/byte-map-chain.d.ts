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
type ByteMap = {
    bytes: readonly MappedByte[];
    emit?: (input: number) => number;
};
export declare function maskBytes(input: readonly MappedByte[], constant: readonly number[], operation: typeof byteMaskOperations[number]): MappedByte[];
export declare function byteMapChain(m: b.Module, values: readonly number[], permutation: ByteMapPermutation): ByteMap | undefined;
export declare function foldByteMap(m: b.Module, expr: number): number;
export declare function byteReplication(bytes: readonly MappedByte[], start: number): {
    channel: number;
    multiplier: bigint;
    keep: bigint;
    flip: bigint;
    repeated: boolean;
} | undefined;
export declare function replicatedByteWords(m: b.Module, bytes: readonly MappedByte[]): ((input: number) => number)[] | undefined;
export {};
