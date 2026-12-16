export function signBit(format) {
    return 1n << BigInt(format.width - 1);
}
export function infinity(format) {
    return BigInt(2 * format.bias + 1) << BigInt(format.fraction);
}
export function dyadic(bits, { fraction, bias }) {
    const implicit = 1n << BigInt(fraction);
    const exponent = Number(bits >> BigInt(fraction));
    return {
        mantissa: (bits & (implicit - 1n)) | (exponent ? implicit : 0n),
        exponent: Math.max(exponent, 1) - bias - fraction,
    };
}
export function signedDyadic(rank, format) {
    const value = dyadic(rank < 0n ? -rank : rank, format);
    return { mantissa: rank < 0n ? -value.mantissa : value.mantissa, exponent: value.exponent };
}
export function signedRank(bits, sign) {
    return bits >= sign ? -(bits & (sign - 1n)) : bits;
}
export function bitsFromRank(rank, sign) {
    return rank < 0n ? sign | -rank : rank;
}
