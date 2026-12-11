import { CallExpression, Expression, IdentifierExpression } from "assemblyscript/dist/assemblyscript.js";
type Product = {
    factor: number;
    parts: {
        shift: number;
        mask: bigint;
    }[];
};
type Half = {
    bias: bigint;
    products: Product[];
};
export declare function constantByteDot(expr: Expression, lanes: 2 | 4, splat: boolean, byteConstructor: boolean): [Half, Half] | undefined;
export declare function narrowedByteDot(args: readonly Expression[], method: (expr: CallExpression) => string | undefined, halfwordConstructor: boolean): {
    source: IdentifierExpression;
    plan: [Half, Half];
    unsigned: false;
} | undefined;
export declare function packedByteDotHalf(half: Half, input: string, name: string, wordType: "u16" | "u32", prefix: string, unsigned?: boolean): {
    steps: string;
    value: string;
};
export {};
