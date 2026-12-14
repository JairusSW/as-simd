import { CallExpression, Expression, IdentifierExpression } from "assemblyscript/dist/assemblyscript.js";
type Product = {
    factor: number;
    parts: {
        shift: number;
        mask: bigint;
    }[];
};
type Half = {
    xor: bigint;
    bias: bigint;
    belowSignBit: boolean;
    products: Product[];
};
export declare function pairedByteDotInputs(args: readonly Expression[], method: (expr: CallExpression) => string | undefined, saved: (ref: IdentifierExpression) => Expression | undefined): [IdentifierExpression, IdentifierExpression] | undefined;
export declare function constantByteDot(expr: Expression, lanes: 2 | 4, splat: boolean, byteConstructor: boolean): [Half, Half] | undefined;
export declare function narrowedByteDot(args: readonly Expression[], method: (expr: CallExpression) => string | undefined, halfwordConstructor: boolean, localCoefficients?: (reference: IdentifierExpression) => readonly number[] | undefined): {
    source: IdentifierExpression;
    plan: [Half, Half];
    named: boolean;
} | undefined;
export declare function packedByteDotHalf(half: Half, input: string, name: string, wordType: "u16" | "u32", prefix: string): {
    steps: string;
    value: string;
};
export {};
