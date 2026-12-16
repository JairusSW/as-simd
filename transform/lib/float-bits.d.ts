export type Format = {
    width: 32 | 64;
    fraction: number;
    bias: number;
};
export declare function signBit(format: Format): bigint;
export declare function infinity(format: Format): bigint;
export declare function dyadic(bits: bigint, { fraction, bias }: Format): {
    mantissa: bigint;
    exponent: number;
};
export declare function signedDyadic(rank: bigint, format: Format): {
    mantissa: bigint;
    exponent: number;
};
export declare function signedRank(bits: bigint, sign: bigint): bigint;
export declare function bitsFromRank(rank: bigint, sign: bigint): bigint;
