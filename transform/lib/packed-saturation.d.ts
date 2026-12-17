type SaturatingLaneOps<T> = {
    splat(value: number): T;
    xor(a: T, b: T): T;
    addSigned(a: T, b: T): T;
    addUnsigned(a: T, b: T): T;
    subUnsigned(a: T, b: T): T;
    subSigned(a: T, b: T): T;
    minUnsigned(a: T, b: T): T;
    maxSigned(a: T, b: T): T;
};
export declare function crossSignSaturation<T>(ops: SaturatingLaneOps<T>, width: 8 | 16, add: boolean, signedResult: boolean, a: T, signedA: boolean, b: T, signedB: boolean, unsignedClamp?: boolean): T | undefined;
export {};
